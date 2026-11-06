import * as v from "valibot";

import { decimalSchema } from "./decimal";
import { successBodySchema } from "./success-body";

/**
 * 受領の評価軸ごとの件数。
 */
const claimCountEntries = {
  positiveCount: v.pipe(v.number(), v.integer()),
  negativeCount: v.pipe(v.number(), v.integer()),
  totalCount: v.pipe(v.number(), v.integer()),
};

/**
 * 受領の確認の結果。
 * 元評価（`EVALUATION`）と分配待ち額（`DISTRIBUTION`）の対象と、評価軸ごとの集計・受領の前後の残高を持つ。
 * 再分配・訂正による本人の増減は、確定の応答だけが返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1meclaimspreview
 */
const claimPreviewSchema = v.object({
  items: v.array(
    v.object({
      firstLedgerEntryId: v.string(),
      kind: v.picklist(["EVALUATION", "DISTRIBUTION"]),
      evaluationCriterionId: v.string(),
      evaluationMonth: v.string(),
      currentAmount: decimalSchema,
    }),
  ),
  byEvaluationCriterion: v.array(
    v.object({
      evaluationCriterionId: v.string(),
      evaluationCriterionName: v.string(),
      claimAmount: decimalSchema,
      ...claimCountEntries,
      balanceBefore: decimalSchema,
      balanceAfter: decimalSchema,
    }),
  ),
  validationHash: v.string(),
});

/**
 * 受領の確認の結果の型。
 */
export type ClaimPreview = v.InferOutput<typeof claimPreviewSchema>;

/**
 * 受領の確認の成功の本文。
 */
export const claimPreviewBodySchema = v.pipe(
  successBodySchema(claimPreviewSchema),
  v.metadata({ ref: "ClaimPreviewBody" }),
);

/**
 * 受領の確定の結果。
 * 同じキーの再送にも、そのキーで受領した件数と評価軸別の受領を返す。
 * `distributionDeltaAmount`は、受領に続く再分配・訂正でこれまでに確定した本人の増減の合計とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1meclaims
 */
const claimResultSchema = v.object({
  claimedCount: v.pipe(v.number(), v.integer()),
  byEvaluationCriterion: v.array(
    v.object({
      evaluationCriterionId: v.string(),
      claimAmount: decimalSchema,
      ...claimCountEntries,
      distributionDeltaAmount: decimalSchema,
    }),
  ),
  completion: v.picklist(["COMPLETED", "INCOMPLETE"]),
});

/**
 * 受領の確定の結果の型。
 */
export type ClaimResult = v.InferOutput<typeof claimResultSchema>;

/**
 * 受領の確定の成功の本文。
 */
export const claimResultBodySchema = v.pipe(
  successBodySchema(claimResultSchema),
  v.metadata({ ref: "ClaimResultBody" }),
);
