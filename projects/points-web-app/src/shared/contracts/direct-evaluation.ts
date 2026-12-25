import * as v from "valibot";

import { decimalSchema } from "./decimal";
import { RECEIPT_STATUSES, recipientInputSchema, recipientResolutionSchema } from "./recipient";
import { pageBodySchema, successBodySchema } from "./success-body";

/**
 * 直接評価の確認・登録と、評価結果の一覧の応答。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#直接評価のapi
 */

// --------------------------------------------------

/**
 * 確認と登録で共通の、1件の照合の結果と評価の内容。
 * 年月だけで入力した評価日時は`null`とする。
 */
const directEvaluationEntryEntries = {
  amount: decimalSchema,
  evaluationMonth: v.string(),
  evaluationAt: v.nullable(v.string()),
  recipientResolution: recipientResolutionSchema,
  receiptStatus: v.picklist(RECEIPT_STATUSES),
};

/**
 * 直接評価の確認の内容。
 * 受取人の自動分配で渡る額は返さない。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1direct-evaluationspreview
 */
const directEvaluationPreviewSchema = v.object({
  entries: v.array(v.object(directEvaluationEntryEntries)),
  validationHash: v.string(),
});

/**
 * 直接評価の確認の内容の型。
 */
export type DirectEvaluationPreview = v.InferOutput<typeof directEvaluationPreviewSchema>;

/**
 * 直接評価の確認の成功の本文。
 */
export const directEvaluationPreviewBodySchema = v.pipe(
  successBodySchema(directEvaluationPreviewSchema),
  v.metadata({ ref: "DirectEvaluationPreviewBody" }),
);

/**
 * 直接評価の登録の結果。
 * `entries`は確定した件だけを要求の順に持ち、残りの件や分配があれば`INCOMPLETE`とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1direct-evaluations
 */
const directEvaluationResultSchema = v.object({
  evaluationCriterionId: v.string(),
  entries: v.array(
    v.object({
      ...directEvaluationEntryEntries,
      recipient: recipientInputSchema,
      memo: v.nullable(v.string()),
      firstLedgerEntryId: v.string(),
    }),
  ),
  completion: v.picklist(["COMPLETED", "INCOMPLETE"]),
});

/**
 * 直接評価の登録の結果の型。
 */
export type DirectEvaluationResult = v.InferOutput<typeof directEvaluationResultSchema>;

/**
 * 直接評価の登録の成功の本文。
 */
export const directEvaluationResultBodySchema = v.pipe(
  successBodySchema(directEvaluationResultSchema),
  v.metadata({ ref: "DirectEvaluationResultBody" }),
);

/**
 * 評価結果の一覧の1件。
 * 代用評価と、本人が決まってから作った評価は、入力した宛先と照合の結果を`null`とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidevaluations
 */
const evaluationResultSchema = v.object({
  firstLedgerEntryId: v.string(),
  kind: v.picklist(["DIRECT_EVALUATION", "SUBSTITUTION_EVALUATION"]),
  evaluationMonth: v.string(),
  evaluationAt: v.nullable(v.string()),
  initialAmount: decimalSchema,
  currentAmount: decimalSchema,
  recipient: v.nullable(recipientInputSchema),
  recipientResolution: v.nullable(recipientResolutionSchema),
  recipientUserId: v.nullable(v.string()),
  receiptStatus: v.picklist(RECEIPT_STATUSES),
  receivedAt: v.nullable(v.string()),
  memo: v.nullable(v.string()),
  actorUserId: v.nullable(v.string()),
  requestId: v.string(),
  createdAt: v.string(),
});

/**
 * 評価結果の一覧の1件の型。
 */
export type EvaluationResult = v.InferOutput<typeof evaluationResultSchema>;

/**
 * 評価結果の一覧の成功の本文。
 */
export const evaluationResultsBodySchema = v.pipe(
  pageBodySchema(evaluationResultSchema),
  v.metadata({ ref: "EvaluationResultsBody" }),
);
