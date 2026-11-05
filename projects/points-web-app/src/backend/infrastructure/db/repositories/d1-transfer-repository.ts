import { and, eq, exists, not, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import {
  pointResultDeltasOf,
  pointResultOperationOf,
} from "../../../domain/notifications/notification";
import { accountKeyOf } from "../../../domain/points/point-account-plan";
import type {
  TransferCommit,
  TransferCommitOutcome,
  TransferRepository,
  TransferState,
  TransferTarget,
} from "../../../usecases/ports/transfer-repository";
import { isNotNullViolation, isUniqueViolation } from "../d1-errors";
import { user } from "../schema/auth";
import { evaluationCriterion, evaluationCriterionVersion } from "../schema/evaluation-criterion";
import { pointAccount, pointLedgerEntry } from "../schema/point-ledger";
import { latestVersion } from "./d1-evaluation-criterion-repository";
import {
  progressIdempotencyResultQueries,
  saveIdempotencyResultQueries,
} from "./d1-idempotency-result-repository";
import {
  finishIdempotencyResultQueries,
  registerRecipientFollowUpQuery,
} from "./d1-ledger-follow-up-queries";
import { isOriginPositionInverted, originPositionGuardQueries } from "./d1-ledger-position-queries";
import { pointResultNotificationQueries } from "./d1-notification-queries";
import {
  hasLedgerInputRows,
  isPointAccountConflict,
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

  async readStateForRows({
    senderId,
    targets,
  }: {
    senderId: string;
    targets: readonly TransferTarget[];
  }): Promise<TransferState> {
    // 件数によらず1つのパラメーターで渡すため、JSONの配列を`json_each()`で展開する。
    const criterionIds = JSON.stringify([
      ...new Set(targets.map(({ evaluationCriterionId }) => evaluationCriterionId)),
    ]);
    const recipientIds = JSON.stringify([
      ...new Set(targets.map(({ recipientUserId }) => recipientUserId)),
    ]);
    const accountPairs = JSON.stringify(
      targets.flatMap(({ evaluationCriterionId, recipientUserId }) => [
        [senderId, evaluationCriterionId],
        [recipientUserId, evaluationCriterionId],
      ]),
    );
    const [criteria, recipients, accounts] = await this.db.batch([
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
      this.db
        .select({
          userId: pointAccount.userId,
          evaluationCriterionId: pointAccount.evaluationCriterionId,
          balance: pointAccount.balance,
          evaluationTotal: pointAccount.evaluationTotal,
          version: pointAccount.version,
        })
        .from(pointAccount)
        .where(
          sql`(${pointAccount.userId}, ${pointAccount.evaluationCriterionId}) IN (SELECT value ->> 0, value ->> 1 FROM json_each(${accountPairs}))`,
        ),
    ]);
    return {
      criteria: new Map(criteria.map((criterion) => [criterion.id, criterion])),
      recipients: new Map(recipients.map((recipient) => [recipient.userId, recipient])),
      accounts: new Map(
        accounts.map(({ userId, evaluationCriterionId, ...state }) => [
          accountKeyOf(userId, evaluationCriterionId),
          state,
        ]),
      ),
    };
  }

  hasInputRows(senderId: string, idempotencyKey: string): Promise<boolean> {
    return hasLedgerInputRows(this.db, senderId, idempotencyKey);
  }

  async commit<TData>({
    committedAt,
    entries,
    accountWrites,
    criterion,
    recipientUserId,
    result,
    start,
  }: TransferCommit<TData>): Promise<TransferCommitOutcome> {
    const [debit] = entries;
    const followUp = registerRecipientFollowUpQuery(this.db, {
      idempotencyResultId: result.id,
      originLedgerEntryIds: [debit.id],
      recipientUserId,
      registeredAt: committedAt,
    });
    // 引き落としの行は元取引の初回行のため、その位置より後の元取引・契機がないことを先に確かめる。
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
      this.preconditionGuardQuery(debit.id, criterion, recipientUserId),
      ...(start
        ? saveIdempotencyResultQueries(this.db, result)
        : progressIdempotencyResultQueries(this.db, result)),
      followUp,
      ...finishIdempotencyResultQueries(this.db, {
        idempotencyResultId: result.id,
        completedAt: committedAt,
      }),
    ];
    const [first, ...rest] = queries;
    try {
      const results = await this.db.batch([first!, ...rest]);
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
   * 挿入した引き落としの行で、計算に使った評価軸の`version`と、宛先が利用中であることを照らす文。
   * どちらかが違えば、その行の`version`をNULLにしてbatch全体を取り消す。
   * 前提が保たれていれば、どの行も書き換えない。
   */
  private preconditionGuardQuery(
    debitId: string,
    criterion: TransferCommit<unknown>["criterion"],
    recipientUserId: string,
  ): BatchItem<"sqlite"> {
    const criterionUnchanged = exists(
      this.db
        .select({ id: evaluationCriterion.id })
        .from(evaluationCriterion)
        .where(
          and(
            eq(evaluationCriterion.id, criterion.id),
            eq(evaluationCriterion.version, criterion.version),
          ),
        ),
    );
    const recipientActive = exists(
      this.db
        .select({ id: user.id })
        .from(user)
        .where(and(eq(user.id, recipientUserId), eq(user.pointsStatus, "ACTIVE"))),
    );
    return this.db
      .update(pointLedgerEntry)
      .set({ version: sql`NULL` })
      .where(and(eq(pointLedgerEntry.id, debitId), not(and(criterionUnchanged, recipientActive)!)));
  }
}

// --------------------------------------------------

/**
 * 計算に使った評価軸か宛先の利用状態が読んだ後に変わったために、確定のbatchが取り消されたかを判定する。
 */
function isTransferPreconditionChanged(error: unknown): boolean {
  return isNotNullViolation(error, "point_ledger_entry.version");
}
