import { and, eq, exists, inArray, not, sql } from "drizzle-orm";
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
} from "../../../usecases/ports/transfer-repository";
import { isNotNullViolation } from "../d1-errors";
import { user } from "../schema/auth";
import { evaluationCriterion, evaluationCriterionVersion } from "../schema/evaluation-criterion";
import { pointAccount, pointLedgerEntry } from "../schema/point-ledger";
import { latestVersion } from "./d1-evaluation-criterion-repository";
import { startLedgerFollowUpQueries } from "./d1-ledger-follow-up-queries";
import { isOriginPositionInverted, originPositionGuardQueries } from "./d1-ledger-position-queries";
import { pointResultNotificationQueries } from "./d1-notification-queries";
import { isPointAccountConflict, pointLedgerCommitQueries } from "./d1-point-ledger-queries";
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

  async readState({
    senderId,
    evaluationCriterionId,
    recipientUserId,
  }: {
    senderId: string;
    evaluationCriterionId: string;
    recipientUserId: string;
  }): Promise<TransferState> {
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
        .where(eq(evaluationCriterion.id, evaluationCriterionId)),
      this.db.select(personProfileColumns).from(user).where(eq(user.id, recipientUserId)),
      this.db
        .select({
          userId: pointAccount.userId,
          balance: pointAccount.balance,
          evaluationTotal: pointAccount.evaluationTotal,
          version: pointAccount.version,
        })
        .from(pointAccount)
        .where(
          and(
            inArray(pointAccount.userId, [senderId, recipientUserId]),
            eq(pointAccount.evaluationCriterionId, evaluationCriterionId),
          ),
        ),
    ]);
    return {
      criterion: criteria[0] ?? null,
      recipient: recipients[0] ?? null,
      accounts: new Map(
        accounts.map(({ userId, ...state }) => [
          accountKeyOf(userId, evaluationCriterionId),
          state,
        ]),
      ),
    };
  }

  async commit<TData>({
    committedAt,
    entries,
    accountWrites,
    criterion,
    recipientUserId,
    result,
  }: TransferCommit<TData>): Promise<TransferCommitOutcome> {
    const [debit] = entries;
    // 引き落としの行は元取引の初回行のため、その位置より後の元取引・契機がないことを先に確かめる。
    // 続きの行は初回行から写すため、初回行の後に入れる。
    const [first, ...rest] = [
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
      ...startLedgerFollowUpQueries(this.db, { result, originLedgerEntryIds: [debit.id] }),
    ];
    try {
      await this.db.batch([first!, ...rest]);
      return "COMMITTED";
    } catch (error) {
      if (
        isPointAccountConflict(error) ||
        isOriginPositionInverted(error) ||
        isTransferPreconditionChanged(error)
      ) {
        return "PRECONDITION_CHANGED";
      }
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
