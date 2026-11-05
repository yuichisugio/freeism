import { and, eq, exists, not, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import { type ExchangeRatePair, pairKeyOf } from "../../../domain/exchange-rates/exchange-rate";
import {
  pointResultDeltasOf,
  pointResultOperationOf,
} from "../../../domain/notifications/notification";
import { accountKeyOf } from "../../../domain/points/point-account-plan";
import type {
  ExchangeCommit,
  ExchangeCommitOutcome,
  ExchangeRepository,
  ExchangeState,
} from "../../../usecases/ports/exchange-repository";
import { isNotNullViolation, isUniqueViolation } from "../d1-errors";
import { evaluationCriterion, evaluationCriterionVersion } from "../schema/evaluation-criterion";
import { exchangeRate } from "../schema/exchange-rate";
import { pointAccount, pointLedgerEntry } from "../schema/point-ledger";
import { latestVersion } from "./d1-evaluation-criterion-repository";
import {
  progressIdempotencyResultQueries,
  saveIdempotencyResultQueries,
} from "./d1-idempotency-result-repository";
import { isOriginPositionInverted, originPositionGuardQueries } from "./d1-ledger-position-queries";
import { pointResultNotificationQueries } from "./d1-notification-queries";
import {
  hasLedgerInputRows,
  isPointAccountConflict,
  pointLedgerCommitQueries,
} from "./d1-point-ledger-queries";
import { manageableBy } from "./manageable-sql";

/**
 * D1の評価軸・交換倍率・`point_account`・`point_ledger_entry`・冪等性の結果を読み書きする、本人の交換の保存先。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント交換する機能
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#業務変更の一括確定
 * @see ../../../http/routes/exchange-routes.worker.test.ts
 */
export class D1ExchangeRepository implements ExchangeRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async readStateForRows({
    userId,
    pairs,
  }: {
    userId: string;
    pairs: readonly ExchangeRatePair[];
  }): Promise<ExchangeState> {
    // 件数によらず1つのパラメーターで渡すため、JSONの配列を`json_each()`で展開する。
    const ids = JSON.stringify([
      ...new Set(
        pairs.flatMap((pair) => [
          pair.sourceEvaluationCriterionId,
          pair.targetEvaluationCriterionId,
        ]),
      ),
    ]);
    const pairValues = JSON.stringify(
      pairs.map((pair) => [pair.sourceEvaluationCriterionId, pair.targetEvaluationCriterionId]),
    );
    const inIds = sql`IN (SELECT value FROM json_each(${ids}))`;
    const [criteria, rates, accounts] = await this.db.batch([
      this.db
        .select({
          id: evaluationCriterion.id,
          name: evaluationCriterion.name,
          isPublic: evaluationCriterion.isPublic,
          manageable: manageableBy(this.db, userId, evaluationCriterion.organizationId).mapWith(
            Boolean,
          ),
          exchangeEnabled: evaluationCriterion.exchangeEnabled,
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
        .where(sql`${evaluationCriterion.id} ${inIds}`),
      this.db
        .select({
          sourceEvaluationCriterionId: exchangeRate.sourceEvaluationCriterionId,
          targetEvaluationCriterionId: exchangeRate.targetEvaluationCriterionId,
          multiplier: exchangeRate.multiplier,
          status: exchangeRate.status,
          version: exchangeRate.version,
        })
        .from(exchangeRate)
        .where(
          sql`(${exchangeRate.sourceEvaluationCriterionId}, ${exchangeRate.targetEvaluationCriterionId}) IN (SELECT value ->> 0, value ->> 1 FROM json_each(${pairValues}))`,
        ),
      this.db
        .select({
          evaluationCriterionId: pointAccount.evaluationCriterionId,
          balance: pointAccount.balance,
          evaluationTotal: pointAccount.evaluationTotal,
          version: pointAccount.version,
        })
        .from(pointAccount)
        .where(
          and(eq(pointAccount.userId, userId), sql`${pointAccount.evaluationCriterionId} ${inIds}`),
        ),
    ]);
    return {
      criteria: new Map(criteria.map((criterion) => [criterion.id, criterion])),
      rates: new Map(rates.map((rate) => [pairKeyOf(rate), rate])),
      accounts: new Map(
        accounts.map(({ evaluationCriterionId, ...state }) => [
          accountKeyOf(userId, evaluationCriterionId),
          state,
        ]),
      ),
    };
  }

  hasInputRows(userId: string, idempotencyKey: string): Promise<boolean> {
    return hasLedgerInputRows(this.db, userId, idempotencyKey);
  }

  async commit<TData>({
    committedAt,
    entries,
    accountWrites,
    criterionVersions,
    rate,
    result,
    start,
  }: ExchangeCommit<TData>): Promise<ExchangeCommitOutcome> {
    const [debit] = entries;
    // 引き落としの行は元取引の初回行のため、その位置より後の元取引・契機がないことを先に確かめる。
    const [first, ...rest] = [
      ...originPositionGuardQueries(this.db, { at: committedAt, id: debit.id }),
      ...pointLedgerCommitQueries(this.db, { now: committedAt, entries, accountWrites }),
      ...pointResultNotificationQueries(this.db, {
        sourceId: result.id,
        operation: pointResultOperationOf(result.scope.operation),
        at: committedAt,
        deltas: pointResultDeltasOf(entries),
      }),
      this.preconditionGuardQuery(debit.id, criterionVersions, rate),
      ...(start
        ? saveIdempotencyResultQueries(this.db, result)
        : progressIdempotencyResultQueries(this.db, result)),
    ];
    try {
      await this.db.batch([first!, ...rest]);
      return "COMMITTED";
    } catch (error) {
      if (
        isPointAccountConflict(error) ||
        isOriginPositionInverted(error) ||
        isExchangePreconditionChanged(error)
      ) {
        return "PRECONDITION_CHANGED";
      }
      if (isUniqueViolation(error)) return "DUPLICATE_INPUT";
      throw error;
    }
  }

  /**
   * 挿入した引き落としの行で、計算に使った評価軸と倍率の`version`を照らす文。
   * 倍率が消えたか、どれかの`version`が変わっていれば、その行の`version`をNULLにしてbatch全体を取り消す。
   * 条件付きの更新は対象の行がなくても失敗しないため、倍率の存在もこの文で確かめる。
   * 前提が保たれていれば、どの行も書き換えない。
   */
  private preconditionGuardQuery(
    debitId: string,
    criterionVersions: ExchangeCommit<unknown>["criterionVersions"],
    rate: ExchangeCommit<unknown>["rate"],
  ): BatchItem<"sqlite"> {
    const rateUnchanged = exists(
      this.db
        .select({ version: exchangeRate.version })
        .from(exchangeRate)
        .where(and(isPairOf(rate), eq(exchangeRate.version, rate.version))),
    );
    const unchangedCriteria = this.db
      .select({ count: sql<number>`count(*)` })
      .from(evaluationCriterion)
      .where(
        or(
          ...criterionVersions.map(({ id, version }) =>
            and(eq(evaluationCriterion.id, id), eq(evaluationCriterion.version, version)),
          ),
        ),
      );
    return this.db
      .update(pointLedgerEntry)
      .set({ version: sql`NULL` })
      .where(
        and(
          eq(pointLedgerEntry.id, debitId),
          not(and(rateUnchanged, sql`(${unchangedCriteria}) = ${criterionVersions.length}`)!),
        ),
      );
  }
}

// --------------------------------------------------

/**
 * 交換倍率の行が、指定した方向の行であるという条件を作る。
 */
function isPairOf(pair: ExchangeRatePair) {
  return and(
    eq(exchangeRate.sourceEvaluationCriterionId, pair.sourceEvaluationCriterionId),
    eq(exchangeRate.targetEvaluationCriterionId, pair.targetEvaluationCriterionId),
  );
}

/**
 * 計算に使った評価軸か倍率が読んだ後に変わったために、確定のbatchが取り消されたかを判定する。
 */
function isExchangePreconditionChanged(error: unknown): boolean {
  return isNotNullViolation(error, "point_ledger_entry.version");
}
