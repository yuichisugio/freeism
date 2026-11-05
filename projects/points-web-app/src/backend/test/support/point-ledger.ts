import BigNumber from "bignumber.js";
import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";

import { createPrefixedId } from "../../domain/ids/prefixed-id";
import {
  pointAccount,
  pointAmountVisibility,
  pointLedgerEntry,
} from "../../infrastructure/db/schema/point-ledger";

/**
 * D1へ直接入れるポイント増減履歴の行。
 * 金額は十進数の文字列で指定する。
 */
export type LedgerEntryRow = Omit<
  Partial<typeof pointLedgerEntry.$inferInsert>,
  "deltaAmount" | "exchangeInputAmount"
> & {
  evaluationCriterionId: string;
  deltaAmount?: string;
  exchangeInputAmount?: string;
};

/**
 * ポイント増減履歴の行を、標準の処理を通さずにD1へ入れ、そのIDを返す。
 * 指定しない必須の列は、増減0・累計評価額へ反映する、今月の直接評価の初回行にする。
 * 初回行は、元取引と増減対象を自分のIDにする。
 */
export async function insertLedgerEntry({
  id = createPrefixedId("ledger"),
  deltaAmount = "0",
  exchangeInputAmount,
  ...rest
}: LedgerEntryRow): Promise<string> {
  await drizzle(env.DB)
    .insert(pointLedgerEntry)
    .values({
      id,
      entryType: "DIRECT_EVALUATION",
      affectsEvaluationTotal: true,
      evaluationMonth: new Date().toISOString().slice(0, 7),
      createdAt: Date.now(),
      originLedgerEntryId: id,
      targetLedgerEntryId: id,
      ...rest,
      deltaAmount: new BigNumber(deltaAmount),
      exchangeInputAmount:
        exchangeInputAmount === undefined ? undefined : new BigNumber(exchangeInputAmount),
    });
  return id;
}

/**
 * 月別設定の確定を契機とする、訂正を終えた契機を、標準の処理を通さずにD1へ入れ、そのIDを返す。
 * 契機には、評価軸の`referenceAt`の月を直接評価にするバージョンを、評価軸の更新者を操作者として入れる。
 * バージョンの`effective_at`と契機の基準時刻は`referenceAt`にするため、同じ評価軸では`referenceAt`を変える。
 * 訂正の行の契機として使うため、段階1と契機の完了の時刻を`referenceAt`にし、後の分配を待たせない。
 */
export async function insertCorrectionTrigger({
  evaluationCriterionId,
  referenceAt,
  id = createPrefixedId("ctrg"),
}: {
  evaluationCriterionId: string;
  referenceAt: number;
  id?: string;
}): Promise<string> {
  const versionId = createPrefixedId("mesver");
  const evaluationMonth = new Date(referenceAt).toISOString().slice(0, 7);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT OR IGNORE INTO monthly_evaluation_setting (target_evaluation_criterion_id, evaluation_month, created_at, updated_at)
      VALUES (?, ?, ?, ?)`,
    ).bind(evaluationCriterionId, evaluationMonth, referenceAt, referenceAt),
    env.DB.prepare(
      `INSERT INTO monthly_evaluation_setting_version (id, target_evaluation_criterion_id, evaluation_month, evaluation_mode, actor_user_id, request_id, idempotency_key, effective_at, confirmation_hash)
      SELECT ?, id, ?, 'DIRECT', updated_by_user_id, 'req_correction', ?, ?, '' FROM evaluation_criterion WHERE id = ?`,
    ).bind(versionId, evaluationMonth, `key-${versionId}`, referenceAt, evaluationCriterionId),
    env.DB.prepare(
      `INSERT INTO correction_trigger (id, kind, monthly_evaluation_setting_version_id, reference_at, corrections_completed_at, completed_at, created_at)
      VALUES (?1, 'MONTHLY_EVALUATION_SETTING', ?2, ?3, ?3, ?3, ?3)`,
    ).bind(id, versionId, referenceAt),
  ]);
  return id;
}

/**
 * 本人と評価軸の口座を、標準の処理を通さずにD1へ入れる。
 * 指定しない残高・累計評価額は0、`version`は1にする。
 */
export async function insertPointAccount({
  userId,
  evaluationCriterionId,
  balance = "0",
  evaluationTotal = "0",
  version = 1,
}: {
  userId: string;
  evaluationCriterionId: string;
  balance?: string;
  evaluationTotal?: string;
  version?: number;
}): Promise<void> {
  const now = Date.now();
  await drizzle(env.DB)
    .insert(pointAccount)
    .values({
      userId,
      evaluationCriterionId,
      balance: new BigNumber(balance),
      evaluationTotal: new BigNumber(evaluationTotal),
      version,
      createdAt: now,
      updatedAt: now,
    });
}

/**
 * 本人と評価軸の金額の公開範囲を、標準の処理を通さずにD1へ入れる。
 * 指定しない公開範囲は非公開にする。
 */
export async function insertAmountVisibility({
  userId,
  evaluationCriterionId,
  isBalancePublic = false,
  isEvaluationTotalPublic = false,
}: {
  userId: string;
  evaluationCriterionId: string;
  isBalancePublic?: boolean;
  isEvaluationTotalPublic?: boolean;
}): Promise<void> {
  await drizzle(env.DB).insert(pointAmountVisibility).values({
    userId,
    evaluationCriterionId,
    isBalancePublic,
    isEvaluationTotalPublic,
    updatedAt: Date.now(),
  });
}
