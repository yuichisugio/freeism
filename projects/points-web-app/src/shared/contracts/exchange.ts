import * as v from "valibot";

import { decimalSchema } from "./decimal";
import { successBodySchema } from "./success-body";

/**
 * 交換の確認・確定の応答の評価軸。
 */
const exchangeCriterionSchema = v.object({
  evaluationCriterionId: v.string(),
  name: v.string(),
  minimumUnit: decimalSchema,
  balanceAfter: decimalSchema,
});

/**
 * 交換の確認・確定とCSVの行で共通の計算項目。
 * 入力額は指定した基準の項目（`sourceAmount`か`targetAmount`）で返し、上限の未使用額は上限指定のときだけ返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1meexchangespreview
 */
export const exchangeViewEntries = {
  source: exchangeCriterionSchema,
  target: exchangeCriterionSchema,
  sourceAmount: v.optional(decimalSchema),
  targetAmount: v.optional(decimalSchema),
  consumedAmount: decimalSchema,
  receivedAmount: decimalSchema,
  multiplier: decimalSchema,
  unusedSourceAmount: v.optional(decimalSchema),
};

/**
 * 交換の確認の内容。
 */
const exchangePreviewSchema = v.object({ ...exchangeViewEntries, validationHash: v.string() });

/**
 * 交換の確認の内容の型。
 */
export type ExchangePreview = v.InferOutput<typeof exchangePreviewSchema>;

/**
 * 交換の確認の成功の本文。
 */
export const exchangePreviewBodySchema = v.pipe(
  successBodySchema(exchangePreviewSchema),
  v.metadata({ ref: "ExchangePreviewBody" }),
);

/**
 * 確定した交換。
 * 確認と同じ計算項目に、初回履歴行のIDと確定日時を加え、交換後の残高は確定後の値とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1meexchanges
 */
const exchangeResultSchema = v.object({
  ...exchangeViewEntries,
  firstLedgerEntryId: v.string(),
  createdAt: v.string(),
});

/**
 * 確定した交換の型。
 */
export type ExchangeResult = v.InferOutput<typeof exchangeResultSchema>;

/**
 * 交換の確定の成功の本文。
 */
export const exchangeResultBodySchema = v.pipe(
  successBodySchema(exchangeResultSchema),
  v.metadata({ ref: "ExchangeResultBody" }),
);
