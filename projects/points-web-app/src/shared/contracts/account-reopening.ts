import * as v from "valibot";

import { decimalSchema } from "./decimal";
import { successBodySchema } from "./success-body";

/**
 * 再開の確認の結果。
 * 評価軸ごとに、再開で引き継ぐ残高・累計評価額を評価軸ID昇順に持つ。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#退会と再開のapi
 */
const accountReopeningPreviewSchema = v.object({
  points: v.array(
    v.object({
      evaluationCriterionId: v.string(),
      name: v.string(),
      balance: decimalSchema,
      evaluationTotal: decimalSchema,
    }),
  ),
});

/**
 * 再開の確認の結果の型。
 */
export type AccountReopeningPreview = v.InferOutput<typeof accountReopeningPreviewSchema>;

/**
 * 再開の確認の成功の本文。
 */
export const accountReopeningPreviewBodySchema = v.pipe(
  successBodySchema(accountReopeningPreviewSchema),
  v.metadata({ ref: "AccountReopeningPreviewBody" }),
);

/**
 * 再開の確定の結果。
 */
const reopenedAccountSchema = v.object({ userId: v.string(), pointsStatus: v.literal("ACTIVE") });

/**
 * 再開の確定の結果の型。
 */
export type ReopenedAccount = v.InferOutput<typeof reopenedAccountSchema>;

/**
 * 再開の確定の成功の本文。
 */
export const reopenedAccountBodySchema = v.pipe(
  successBodySchema(reopenedAccountSchema),
  v.metadata({ ref: "ReopenedAccountBody" }),
);
