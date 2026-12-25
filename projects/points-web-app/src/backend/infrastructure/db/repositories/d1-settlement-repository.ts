import { and, eq, exists, not, type SQL, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import { pointResultDeltasOf } from "../../../domain/notifications/notification";
import {
  SETTLEMENT_SCOPE,
  type SettlementPayer,
  type SettlementState,
} from "../../../domain/settlements/settlement";
import type {
  SettlementCommit,
  SettlementCommitOutcome,
  SettlementReadRequest,
  SettlementRepository,
} from "../../../usecases/ports/settlement-repository";
import { parseBetterAuthJson } from "../columns/better-auth-json";
import { isNotNullViolation, isUniqueViolation } from "../d1-errors";
import { oauthConsent, user } from "../schema/auth";
import { evaluationCriterion } from "../schema/evaluation-criterion";
import { idempotencyResult } from "../schema/idempotency-result";
import { saveIdempotencyResultQueries } from "./d1-idempotency-result-repository";
import { isOriginPositionInverted, originPositionGuardQueries } from "./d1-ledger-position-queries";
import { pointResultNotificationQueries } from "./d1-notification-queries";
import {
  accountStatesOf,
  isPointAccountConflict,
  pointAccountStatesQuery,
  pointLedgerCommitQueries,
} from "./d1-point-ledger-queries";

/**
 * D1の評価軸・利用者・`oauth_consent`・`point_account`・`point_ledger_entry`・冪等性の結果を読み書きする、精算の保存先。
 * 評価軸・本人・口座は件数によらず1つのパラメーターで渡すため、JSONの配列を`json_each()`で展開する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#落札精算の引き落とし
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#業務変更の一括確定
 * @see ../../../http/routes/settlement-routes.worker.test.ts
 */
export class D1SettlementRepository implements SettlementRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async readState({
    clientId,
    criterionIds,
    userIds,
    accounts,
  }: SettlementReadRequest): Promise<SettlementState> {
    const [criteria, payers, accountRows] = await this.db.batch([
      this.db
        .select({ id: evaluationCriterion.id, status: evaluationCriterion.status })
        .from(evaluationCriterion)
        .where(sql`${evaluationCriterion.id} ${inJsonArray(criterionIds)}`),
      this.db
        .select({
          id: user.id,
          pointsStatus: user.pointsStatus,
          banned: user.banned,
          consentScopes: oauthConsent.scopes,
        })
        .from(user)
        .leftJoin(
          oauthConsent,
          and(eq(oauthConsent.userId, user.id), eq(oauthConsent.clientId, clientId)),
        )
        .where(sql`${user.id} ${inJsonArray(userIds)}`),
      pointAccountStatesQuery(this.db, accounts),
    ]);
    return {
      criterionStatuses: new Map(criteria.map(({ id, status }) => [id, status])),
      payers: new Map(
        payers.map(({ id, pointsStatus, banned, consentScopes }): [string, SettlementPayer] => [
          id,
          {
            pointsStatus,
            banned: banned === true,
            consentScopes: parseBetterAuthJson<string[]>(consentScopes),
          },
        ]),
      ),
      accounts: accountStatesOf(accountRows),
    };
  }

  async commit<TData>({
    clientId,
    criterionIds,
    userIds,
    committedAt,
    entries,
    accountWrites,
    result,
  }: SettlementCommit<TData>): Promise<SettlementCommitOutcome> {
    const origin = entries[0];
    const [first, ...rest] = [
      // 最初の行は元取引の初回行のため、その位置より後の元取引・契機がないことを先に確かめる。
      ...(origin === undefined
        ? []
        : originPositionGuardQueries(this.db, { at: committedAt, id: origin.id })),
      ...pointLedgerCommitQueries(this.db, { now: committedAt, entries, accountWrites }),
      ...pointResultNotificationQueries(this.db, {
        sourceId: result.id,
        operation: "SETTLEMENT",
        at: committedAt,
        deltas: pointResultDeltasOf(entries),
      }),
      ...saveIdempotencyResultQueries(this.db, result),
      this.preconditionGuardQuery(result.id, { clientId, criterionIds, userIds }),
    ];
    try {
      await this.db.batch([first!, ...rest]);
      return "COMMITTED";
    } catch (error) {
      if (
        isPointAccountConflict(error) ||
        isOriginPositionInverted(error) ||
        isSettlementPreconditionChanged(error)
      ) {
        return "PRECONDITION_CHANGED";
      }
      if (isUniqueViolation(error)) return "DUPLICATE_RESULT";
      throw error;
    }
  }

  /**
   * 挿入した冪等性の結果の行で、判定の前提を照らす文。
   * 指定した全評価軸が存在して利用中であり、全支払名義が利用中・ログイン停止なしで、呼び出し元への同意に`points:edit`を含むことを件数で確かめる。
   * 満たさなければ結果の`request_hash`をNULLにして、batch全体を取り消す。
   * 必要額がすべて0で引き落としの行がない精算でも照らせるよう、必ず挿入する結果の行を使う。
   * 前提が保たれていれば、どの行も書き換えない。
   */
  private preconditionGuardQuery(
    resultId: string,
    { clientId, criterionIds, userIds }: Omit<SettlementReadRequest, "accounts">,
  ): BatchItem<"sqlite"> {
    const activeCriteria = this.db
      .select({ count: sql<number>`count(*)` })
      .from(evaluationCriterion)
      .where(
        and(
          sql`${evaluationCriterion.id} ${inJsonArray(criterionIds)}`,
          eq(evaluationCriterion.status, "ACTIVE"),
        ),
      );
    // Better AuthのJSONの列は、JSONの文字列をさらにJSONの文字列にして保存するため、`->> '$'`で配列の文字列へ戻す。
    const grantsSettlement = this.db
      .select({ id: oauthConsent.id })
      .from(oauthConsent)
      .where(
        and(
          eq(oauthConsent.userId, user.id),
          eq(oauthConsent.clientId, clientId),
          sql`EXISTS (SELECT 1 FROM json_each(${oauthConsent.scopes} ->> '$') WHERE value = ${SETTLEMENT_SCOPE})`,
        ),
      );
    const payablePayers = this.db
      .select({ count: sql<number>`count(*)` })
      .from(user)
      .where(
        and(
          sql`${user.id} ${inJsonArray(userIds)}`,
          eq(user.pointsStatus, "ACTIVE"),
          sql`${user.banned} IS NOT 1`,
          exists(grantsSettlement),
        ),
      );
    return this.db
      .update(idempotencyResult)
      .set({ requestHash: sql`NULL` })
      .where(
        and(
          eq(idempotencyResult.id, resultId),
          not(
            and(
              sql`(${activeCriteria}) = ${criterionIds.length}`,
              sql`(${payablePayers}) = ${userIds.length}`,
            )!,
          ),
        ),
      );
  }
}

// --------------------------------------------------

/**
 * 値がJSONの配列のどれかと一致する条件の右辺。
 */
function inJsonArray(values: readonly string[]): SQL {
  return sql`IN (SELECT value FROM json_each(${JSON.stringify(values)}))`;
}

/**
 * 判定の前提が読んだ後に変わったために、確定のbatchが取り消されたかを判定する。
 */
function isSettlementPreconditionChanged(error: unknown): boolean {
  return isNotNullViolation(error, "idempotency_result.request_hash");
}
