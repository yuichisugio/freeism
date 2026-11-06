import * as v from "valibot";

import { successBodySchema } from "./success-body";

/**
 * 本人の残高一覧の1件。
 * 金額は、共通の書式の十進数の文字列とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#本人の残高一覧api
 */
const pointBalanceSchema = v.object({
  evaluationCriterionId: v.string(),
  name: v.string(),
  status: v.picklist(["ACTIVE", "INACTIVE"]),
  minimumUnit: v.string(),
  balance: v.string(),
});

/**
 * 本人の残高一覧の1件の型。
 */
export type PointBalance = v.InferOutput<typeof pointBalanceSchema>;

/**
 * 本人の残高一覧の成功の本文。
 */
export const pointBalancesBodySchema = successBodySchema(v.array(pointBalanceSchema));
