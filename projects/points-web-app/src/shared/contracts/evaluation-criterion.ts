import * as v from "valibot";

import { decimalSchema } from "./decimal";
import { adminSchema, personSchema } from "./person";
import { calculationItemSchema, TARGET_STATUSES } from "./point-package";
import { detailPageBodySchema } from "./success-body";

/**
 * 代用元の評価軸。
 * 非公開の代用元は、閲覧者の管理権限にかかわらず名前とIDを隠す。
 */
const substitutionSourceSchema = v.variant("hidden", [
  v.object({ hidden: v.literal(false), evaluationCriterionId: v.string(), name: v.string() }),
  v.strictObject({ hidden: v.literal(true) }),
]);

/**
 * 月別評価方式の1件。
 * 代用評価の月だけが、係数と代用元を持つ。
 */
export const monthlyEvaluationSettingSchema = v.object({
  evaluationMonth: v.string(),
  evaluationMode: v.picklist(["DIRECT", "SUBSTITUTION"]),
  version: v.pipe(v.number(), v.integer()),
  coefficient: v.optional(decimalSchema),
  source: v.optional(substitutionSourceSchema),
});

/**
 * 月別評価方式の1件の型。
 */
export type MonthlyEvaluationSetting = v.InferOutput<typeof monthlyEvaluationSettingSchema>;

/**
 * 評価軸の詳細。
 * 公開の取得では、非公開の管理者・更新者を隠す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionid
 */
const evaluationCriterionSchema = v.object({
  type: v.literal("EVALUATION_CRITERION"),
  id: v.string(),
  name: v.string(),
  description: v.string(),
  relatedUrl: v.array(v.string()),
  isPublic: v.boolean(),
  status: v.picklist(TARGET_STATUSES),
  editable: v.boolean(),
  transferEnabled: v.boolean(),
  exchangeEnabled: v.boolean(),
  buyNowEnabled: v.boolean(),
  autoDistributionMode: v.picklist(["OWN_SHARE", "ADDITIONAL_ISSUANCE"]),
  minimumUnit: decimalSchema,
  createdAt: v.string(),
  updatedAt: v.string(),
  version: v.pipe(v.number(), v.integer()),
  admins: v.array(adminSchema),
  updatedBy: personSchema,
  statusChangedBy: v.nullable(personSchema),
  statusChangedAt: v.nullable(v.string()),
  monthlyEvaluationSettings: v.array(monthlyEvaluationSettingSchema),
  calculation: v.array(calculationItemSchema),
});

/**
 * 評価軸の詳細の型。
 */
export type EvaluationCriterionDetail = v.InferOutput<typeof evaluationCriterionSchema>;

/**
 * 評価軸の詳細の成功の本文。
 * `meta`には、月別評価方式のページ情報を入れる。
 */
export const evaluationCriterionBodySchema = v.pipe(
  detailPageBodySchema(evaluationCriterionSchema),
  v.metadata({ ref: "EvaluationCriterionBody" }),
);

/**
 * 評価軸の詳細の成功の本文の型。
 */
export type EvaluationCriterionBody = v.InferOutput<typeof evaluationCriterionBodySchema>;
