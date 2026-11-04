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
