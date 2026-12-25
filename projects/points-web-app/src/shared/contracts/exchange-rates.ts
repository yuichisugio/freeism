import * as v from "valibot";

import { decimalSchema } from "./decimal";
import { pageBodySchema, successBodySchema } from "./success-body";

/**
 * 交換倍率の一覧で絞り込む、指定した軸の側。
 * `SOURCE`は指定した軸を交換元とする設定、`TARGET`は交換先とする設定とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidexchange-rates
 */
export const EXCHANGE_RATE_DIRECTIONS = ["SOURCE", "TARGET"] as const;

/**
 * 交換倍率の一覧で絞り込む、指定した軸の側の型。
 */
export type ExchangeRateDirection = (typeof EXCHANGE_RATE_DIRECTIONS)[number];

/**
 * 交換できない理由。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidexchange-rates
 */
export const EXCHANGE_UNAVAILABLE_REASONS = [
  "RATE_DISABLED",
  "SOURCE_EXCHANGE_DISABLED",
  "TARGET_EXCHANGE_DISABLED",
] as const;

/**
 * 交換できない理由の型。
 */
export type ExchangeUnavailableReason = (typeof EXCHANGE_UNAVAILABLE_REASONS)[number];

/**
 * 交換倍率の一覧の1件。
 * 交換できない場合は、その理由を持つ。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidexchange-rates
 */
const exchangeRateSchema = v.object({
  source: v.object({ evaluationCriterionId: v.string(), name: v.string() }),
  target: v.object({ evaluationCriterionId: v.string(), name: v.string() }),
  multiplier: decimalSchema,
  status: v.picklist(["ACTIVE", "DISABLED"]),
  version: v.pipe(v.number(), v.integer()),
  exchangeAvailable: v.boolean(),
  unavailableReasons: v.array(v.picklist(EXCHANGE_UNAVAILABLE_REASONS)),
  editable: v.boolean(),
});

/**
 * 交換倍率の一覧の1件の型。
 */
export type ExchangeRate = v.InferOutput<typeof exchangeRateSchema>;

/**
 * 交換倍率の一覧の成功の本文。
 */
export const exchangeRatesBodySchema = v.pipe(
  pageBodySchema(exchangeRateSchema),
  v.metadata({ ref: "ExchangeRatesBody" }),
);

/**
 * 交換倍率の一覧の成功の本文の型。
 */
export type ExchangeRatesBody = v.InferOutput<typeof exchangeRatesBodySchema>;

/**
 * 交換倍率の設定・削除の1件の結果。
 * 削除では、倍率・状態・`version`を`null`とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1exchange-rates
 */
export const exchangeRateChangeSchema = v.object({
  action: v.picklist(["CREATE", "UPDATE", "DELETE"]),
  sourceEvaluationCriterionId: v.string(),
  targetEvaluationCriterionId: v.string(),
  multiplier: v.nullable(decimalSchema),
  status: v.nullable(v.picklist(["ACTIVE", "DISABLED"])),
  version: v.nullable(v.pipe(v.number(), v.integer())),
});

/**
 * 交換倍率のまとめての設定の結果。
 */
const exchangeRatesUpdateSchema = v.object({ results: v.array(exchangeRateChangeSchema) });

/**
 * 交換倍率のまとめての設定の結果の型。
 */
export type ExchangeRatesUpdate = v.InferOutput<typeof exchangeRatesUpdateSchema>;

/**
 * 交換倍率のまとめての設定の成功の本文。
 */
export const exchangeRatesUpdateBodySchema = v.pipe(
  successBodySchema(exchangeRatesUpdateSchema),
  v.metadata({ ref: "ExchangeRatesUpdateBody" }),
);
