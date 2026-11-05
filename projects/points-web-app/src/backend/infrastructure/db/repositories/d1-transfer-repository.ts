import { and, eq, not, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import {
  pointResultDeltasOf,
  pointResultOperationOf,
} from "../../../domain/notifications/notification";
import type { PersonProfile } from "../../../domain/users/points-user";
import type {
  TransferCommit,
  TransferCriterion,
  TransferCommitOutcome,
  TransferRepository,
  TransferState,
  TransferTarget,
  TransferUnitState,
} from "../../../usecases/ports/transfer-repository";
import { isNotNullViolation, isUniqueViolation } from "../d1-errors";
import { user } from "../schema/auth";
import { evaluationCriterion, evaluationCriterionVersion } from "../schema/evaluation-criterion";
import { pointLedgerEntry } from "../schema/point-ledger";
import { latestVersion } from "./d1-evaluation-criterion-repository";
import {
  progressIdempotencyResultQueries,
  saveIdempotencyResultQueries,
} from "./d1-idempotency-result-repository";
import {
  distributingUsersQuery,
  distributionNotStartedGuardQueries,
  finishIdempotencyResultQueries,
  registerRecipientFollowUpQuery,
} from "./d1-ledger-follow-up-queries";
import { isOriginPositionInverted, originPositionGuardQueries } from "./d1-ledger-position-queries";
import { pointResultNotificationQueries } from "./d1-notification-queries";
import {
  accountStatesOf,
  hasLedgerInputRows,
  isPointAccountConflict,
  pointAccountStatesQuery,
  pointLedgerCommitQueries,
} from "./d1-point-ledger-queries";
import { personProfileColumns } from "./d1-user-repository";
import { manageableBy } from "./manageable-sql";

/**
 * D1の評価軸・利用者・`point_account`・`point_ledger_entry`・冪等性の結果・続きを読み書きする、本人の譲渡の保存先。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント譲渡する機能
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#業務変更の一括確定
 * @see ../../../http/routes/transfer-routes.worker.test.ts
 */
export class D1TransferRepository implements TransferRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async readStateForRows(request: {
    senderId: string;
    targets: readonly TransferTarget[];
  }): Promise<TransferState> {
    const [criteria, recipients, accounts] = await this.db.batch(this.stateQueriesOf(request));
    return transferStateOf(criteria, recipients, accounts);
  }

  async readUnitStateForRows({
    at,
    ...request
  }: {
    senderId: string;
    targets: readonly TransferTarget[];
    at: number;
  }): Promise<TransferUnitState> {
    const recipientIds = [
      ...new Set(request.targets.map(({ recipientUserId }) => recipientUserId)),
    ];
    const [criteria, recipients, accounts, distributing] = await this.db.batch([
      ...this.stateQueriesOf(request),
      distributingUsersQuery(this.db, recipientIds, at),
    ]);
    return {
      ...transferStateOf(criteria, recipients, accounts),
      distributingRecipientIds: new Set(distributing.map(({ id }) => id)),
    };
  }

  hasInputRows(senderId: string, idempotencyKey: string): Promise<boolean> {
    return hasLedgerInputRows(this.db, senderId, idempotencyKey);
  }

  async commit<TData>({
    committedAt,
    entries,
    accountWrites,
    criteria,
    recipientUserIds,
    distributingOrigin,
    result,
    start,
  }: TransferCommit<TData>): Promise<TransferCommitOutcome> {
    const debit = entries[0]!;
    const followUp =
      distributingOrigin === null
        ? null
        : registerRecipientFollowUpQuery(this.db, {
            idempotencyResultId: result.id,
            originLedgerEntryIds: [distributingOrigin.ledgerEntryId],
            recipientUserId: distributingOrigin.recipientUserId,
            registeredAt: committedAt,
          });
    // 引き落としの行は元取引の初回行のため、最初の行の位置より後の元取引・契機がないことを先に確かめる。
    // 続きの行は初回行から写すため、初回行と結果の後に入れる。
    // 続きを登録しなかった結果は、最後の文で続きを終える。
    const queries = [
      ...originPositionGuardQueries(this.db, { at: committedAt, id: debit.id }),
      ...pointLedgerCommitQueries(this.db, { now: committedAt, entries, accountWrites }),
      // 受取人の分配の続きも、同じ冪等性の結果を確定元にして同じ通知へ額を足す。
      ...pointResultNotificationQueries(this.db, {
        sourceId: result.id,
        operation: pointResultOperationOf(result.scope.operation),
        at: committedAt,
        deltas: pointResultDeltasOf(entries),
      }),
      this.preconditionGuardQuery(debit.id, criteria, recipientUserIds),
      ...distributionNotStartedGuardQueries(this.db, {
        ledgerEntryId: debit.id,
        recipientUserIds: recipientUserIds.filter(
          (recipientUserId) => recipientUserId !== distributingOrigin?.recipientUserId,
        ),
        at: committedAt,
      }),
      ...(start
        ? saveIdempotencyResultQueries(this.db, result)
        : progressIdempotencyResultQueries(this.db, result)),
      ...(followUp === null
        ? []
        : [
            followUp,
            ...finishIdempotencyResultQueries(this.db, {
              idempotencyResultId: result.id,
              completedAt: committedAt,
            }),
          ]),
    ];
    const [first, ...rest] = queries;
    try {
      const results = await this.db.batch([first!, ...rest]);
      if (followUp === null) return "COMMITTED";
      const registered = results[queries.indexOf(followUp)] as readonly unknown[];
      return registered.length > 0 ? "COMMITTED" : "COMMITTED_WITHOUT_FOLLOW_UP";
    } catch (error) {
      if (
        isPointAccountConflict(error) ||
        isOriginPositionInverted(error) ||
        isTransferPreconditionChanged(error)
      ) {
        return "PRECONDITION_CHANGED";
      }
      if (isUniqueViolation(error)) return "DUPLICATE_INPUT";
      throw error;
    }
  }

  /**
   * 状態を読む評価軸・宛先・口座の問い合わせを、`db.batch()`へ入れる順に返す。
   * 件数によらず1つのパラメーターで渡すため、JSONの配列を`json_each()`で展開する。
   */
  private stateQueriesOf({
    senderId,
    targets,
  }: {
    senderId: string;
    targets: readonly TransferTarget[];
  }) {
    const criterionIds = JSON.stringify([
      ...new Set(targets.map(({ evaluationCriterionId }) => evaluationCriterionId)),
    ]);
    const recipientIds = JSON.stringify([
      ...new Set(targets.map(({ recipientUserId }) => recipientUserId)),
    ]);
    const accountRefs = targets.flatMap(({ evaluationCriterionId, recipientUserId }) => [
      { userId: senderId, evaluationCriterionId },
      { userId: recipientUserId, evaluationCriterionId },
    ]);
    return [
      this.db
        .select({
          id: evaluationCriterion.id,
          name: evaluationCriterion.name,
          isPublic: evaluationCriterion.isPublic,
          manageable: manageableBy(this.db, senderId, evaluationCriterion.organizationId).mapWith(
            Boolean,
          ),
          transferEnabled: evaluationCriterion.transferEnabled,
          minimumUnit: evaluationCriterionVersion.minimumUnit,
          version: evaluationCriterion.version,
        })
        .from(evaluationCriterion)
        .innerJoin(
          evaluationCriterionVersion,
          and(
            eq(evaluationCriterionVersion.evaluationCriterionId, evaluationCriterion.id),
            eq(evaluationCriterionVersion.effectiveAt, latestVersion),
          ),
        )
        .where(sql`${evaluationCriterion.id} IN (SELECT value FROM json_each(${criterionIds}))`),
      this.db
        .select(personProfileColumns)
        .from(user)
        .where(sql`${user.id} IN (SELECT value FROM json_each(${recipientIds}))`),
      pointAccountStatesQuery(this.db, accountRefs),
    ] as const;
  }

  /**
   * 挿入した最初の引き落としの行で、計算に使った評価軸の`version`と、宛先が利用中であることを照らす文。
   * どれかが違えば、その行の`version`をNULLにしてbatch全体を取り消す。
   * 評価軸と宛先は件数によらず1つのパラメーターで渡すため、JSONの配列を`json_each()`で展開し、件数で照らす。
   * 前提が保たれていれば、どの行も書き換えない。
   */
  private preconditionGuardQuery(
    debitId: string,
    criteria: TransferCommit<unknown>["criteria"],
    recipientUserIds: readonly string[],
  ): BatchItem<"sqlite"> {
    const criterionValues = JSON.stringify(criteria.map(({ id, version }) => [id, version]));
    const unchangedCriteria = this.db
      .select({ count: sql<number>`count(*)` })
      .from(evaluationCriterion)
      .where(
        sql`(${evaluationCriterion.id}, ${evaluationCriterion.version}) IN (SELECT value ->> 0, value ->> 1 FROM json_each(${criterionValues}))`,
      );
    const activeRecipients = this.db
      .select({ count: sql<number>`count(*)` })
      .from(user)
      .where(
        and(
          sql`${user.id} IN (SELECT value FROM json_each(${JSON.stringify(recipientUserIds)}))`,
          eq(user.pointsStatus, "ACTIVE"),
        ),
      );
    return this.db
      .update(pointLedgerEntry)
      .set({ version: sql`NULL` })
      .where(
        and(
          eq(pointLedgerEntry.id, debitId),
          not(
            and(
              sql`(${unchangedCriteria}) = ${criteria.length}`,
              sql`(${activeRecipients}) = ${recipientUserIds.length}`,
            )!,
          ),
        ),
      );
  }
}

// --------------------------------------------------

/**
 * 評価軸・宛先の前提か、確定の単位にまとめた行の宛先の自動分配の設定が読んだ後に変わったために、確定のbatchが取り消されたかを判定する。
 */
function isTransferPreconditionChanged(error: unknown): boolean {
  return isNotNullViolation(error, "point_ledger_entry.version");
}

// --------------------------------------------------

/**
 * 読んだ評価軸・宛先・口座から、譲渡の状態を作る。
 */
function transferStateOf(
  criteria: readonly TransferCriterion[],
  recipients: readonly PersonProfile[],
  accounts: Parameters<typeof accountStatesOf>[0],
): TransferState {
  return {
    criteria: new Map(criteria.map((criterion) => [criterion.id, criterion])),
    recipients: new Map(recipients.map((recipient) => [recipient.userId, recipient])),
    accounts: accountStatesOf(accounts),
  };
}
