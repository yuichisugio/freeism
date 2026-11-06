import * as v from "valibot";

import { decimalSchema } from "./decimal";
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
  minimumUnit: decimalSchema,
  balance: decimalSchema,
});

/**
 * 本人の残高一覧の1件の型。
 */
export type PointBalance = v.InferOutput<typeof pointBalanceSchema>;

/**
 * 本人の残高一覧の成功の本文。
 */
export const pointBalancesBodySchema = successBodySchema(v.array(pointBalanceSchema));

/**
 * 公開された金額のバッジ。
 * Shields.ioのエンドポイント形式とし、成功の本文`{ data, meta }`で包まない。
 * `message`は、表示用に3桁ごとの区切りを付けた金額とする。
 * @see https://shields.io/badges/endpoint-badge
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#get-apiv1usersuseridpointsevaluationcriterionidbadge
 */
export const pointBadgeSchema = v.pipe(
  v.object({ schemaVersion: v.literal(1), label: v.string(), message: v.string() }),
  v.metadata({ ref: "PointBadge" }),
);

/**
 * 公開された金額のバッジの型。
 */
export type PointBadge = v.InferOutput<typeof pointBadgeSchema>;
