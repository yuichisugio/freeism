import * as v from "valibot";

import { decimalSchema } from "./decimal";
import { RECEIPT_STATUSES, recipientInputSchema } from "./recipient";
import { detailPageBodySchema, successBodySchema } from "./success-body";

/**
 * 月別評価方式の試算・確定の応答。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価代用のapi
 */

// --------------------------------------------------

/**
 * 試算で示す代用元の評価軸。
 * 非公開の代用元は、管理者にも名前とIDを隠す。
 */
const sourceCriterionSchema = v.variant("hidden", [
  v.object({ hidden: v.literal(false), evaluationCriterionId: v.string(), name: v.string() }),
  v.strictObject({ hidden: v.literal(true) }),
]);

/**
 * 1か月の方式・代用元・係数。
 * 直接評価の月は、代用元と係数を`null`とする。
 */
const settingValueEntries = {
  evaluationMode: v.picklist(["DIRECT", "SUBSTITUTION"]),
  sourceEvaluationCriterion: v.nullable(sourceCriterionSchema),
  coefficient: v.nullable(decimalSchema),
};

/**
 * 試算の1か月。
 * 今の設定（新しい月は`null`）・変更後の設定と、受取先の数・未受領の数・増減の正負別の合計を持つ。
 */
export const monthlyEvaluationPreviewMonthSchema = v.object({
  evaluationMonth: v.string(),
  current: v.nullable(
    v.object({ ...settingValueEntries, version: v.pipe(v.number(), v.integer()) }),
  ),
  proposed: v.object(settingValueEntries),
  summary: v.object({
    recipientCount: v.pipe(v.number(), v.integer()),
    unclaimedCount: v.pipe(v.number(), v.integer()),
    positiveTotal: decimalSchema,
    negativeTotal: decimalSchema,
  }),
});

/**
 * 試算の1か月の型。
 */
export type MonthlyEvaluationPreviewMonth = v.InferOutput<
  typeof monthlyEvaluationPreviewMonthSchema
>;

/**
 * 月別評価方式の試算の内容。
 * `changes`は受取先ごとの増減の1ページとし、分配による増減は含まない。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidmonthly-evaluation-settingspreview
 */
const monthlyEvaluationPreviewSchema = v.object({
  months: v.array(monthlyEvaluationPreviewMonthSchema),
  changes: v.array(
    v.object({
      evaluationMonth: v.string(),
      recipientUserId: v.nullable(v.string()),
      recipient: v.nullable(recipientInputSchema),
      currentAmount: decimalSchema,
      newAmount: decimalSchema,
      deltaAmount: decimalSchema,
      receiptStatus: v.picklist(RECEIPT_STATUSES),
    }),
  ),
  validationHash: v.string(),
});

/**
 * 月別評価方式の試算の内容の型。
 */
export type MonthlyEvaluationPreview = v.InferOutput<typeof monthlyEvaluationPreviewSchema>;

/**
 * 月別評価方式の試算の成功の本文。
 * `meta`には、受取先ごとの増減のページ情報を入れる。
 */
export const monthlyEvaluationPreviewBodySchema = v.pipe(
  detailPageBodySchema(monthlyEvaluationPreviewSchema),
  v.metadata({ ref: "MonthlyEvaluationPreviewBody" }),
);

/**
 * 月別評価方式の確定の結果。
 * `settings`はこのキーで確定した月とし、続きが残る間は`INCOMPLETE`とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1evaluation-criteriaevaluationcriterionidmonthly-evaluation-settings
 */
const monthlyEvaluationSettingResultSchema = v.object({
  settings: v.array(
    v.object({
      evaluationCriterionId: v.string(),
      evaluationMonth: v.string(),
      evaluationMode: v.picklist(["DIRECT", "SUBSTITUTION"]),
      sourceEvaluationCriterionId: v.nullable(v.string()),
      coefficient: v.nullable(decimalSchema),
      version: v.pipe(v.number(), v.integer()),
    }),
  ),
  completion: v.picklist(["COMPLETED", "INCOMPLETE"]),
  lastCompletedMonth: v.nullable(v.string()),
});

/**
 * 月別評価方式の確定の結果の型。
 */
export type MonthlyEvaluationSettingResult = v.InferOutput<
  typeof monthlyEvaluationSettingResultSchema
>;

/**
 * 月別評価方式の確定の成功の本文。
 */
export const monthlyEvaluationSettingResultBodySchema = v.pipe(
  successBodySchema(monthlyEvaluationSettingResultSchema),
  v.metadata({ ref: "MonthlyEvaluationSettingResultBody" }),
);
