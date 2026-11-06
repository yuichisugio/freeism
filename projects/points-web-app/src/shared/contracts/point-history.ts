import * as v from "valibot";

import { decimalSchema } from "./decimal";
import { pageBodySchema } from "./success-body";

/**
 * 履歴の1件の操作の種類。
 * 自動計算による訂正は、元の操作の種類とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1usersuseridhistory
 */
export const POINT_HISTORY_KINDS = [
  "DIRECT_EVALUATION",
  "SUBSTITUTION_EVALUATION",
  "DISTRIBUTION",
  "TRANSFER",
  "EXCHANGE",
  "SETTLEMENT",
] as const;

/**
 * 履歴の1件の操作の種類の型。
 */
export type PointHistoryKind = (typeof POINT_HISTORY_KINDS)[number];

/**
 * 履歴の1件の、評価軸の増減。
 * 訂正前・訂正後の額は訂正で、受領日時は本人にだけ返す。
 */
const pointHistoryChangeSchema = v.object({
  evaluationCriterionId: v.string(),
  name: v.string(),
  deltaAmount: decimalSchema,
  firstLedgerEntryId: v.string(),
  previousAmount: v.optional(decimalSchema),
  currentAmount: v.optional(decimalSchema),
  receivedAt: v.optional(v.string()),
});

/**
 * 実行単位の履歴の1件。
 * 交換の適用倍率と譲渡の相手は本人にだけ返し、精算したサービスは公開の取得でも返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1usersuseridhistory
 */
export const pointHistoryItemSchema = v.object({
  kind: v.picklist(POINT_HISTORY_KINDS),
  isCorrection: v.boolean(),
  occurredAt: v.string(),
  evaluationMonth: v.nullable(v.string()),
  evaluationAt: v.nullable(v.string()),
  changes: v.array(pointHistoryChangeSchema),
  exchangeMultiplier: v.optional(decimalSchema),
  counterpartyUserId: v.optional(v.string()),
  settlementClient: v.optional(v.object({ clientId: v.string(), name: v.nullable(v.string()) })),
});

/**
 * 履歴の1件の型。
 */
export type PointHistoryItem = v.InferOutput<typeof pointHistoryItemSchema>;

/**
 * 利用者の履歴の成功の本文。
 */
export const pointHistoryBodySchema = v.pipe(
  pageBodySchema(pointHistoryItemSchema),
  v.metadata({ ref: "PointHistoryBody" }),
);

/**
 * 利用者の履歴の成功の本文の型。
 */
export type PointHistoryBody = v.InferOutput<typeof pointHistoryBodySchema>;
