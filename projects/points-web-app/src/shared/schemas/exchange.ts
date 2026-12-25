import * as v from "valibot";

import { positiveAmountTextSchema, validationHashSchema } from "./common";

/**
 * 交換元と同じ交換先の、入力エラーのコード。
 */
export const EXCHANGE_SAME_CRITERION_CODE = "EXCHANGE_SAME_EVALUATION_CRITERION";

/**
 * 消費上限と希望最低受取額の両方の指定・両方の省略の、入力エラーのコード。
 */
const EXCHANGE_AMOUNT_REQUIRED_CODE = "SOURCE_OR_TARGET_AMOUNT_REQUIRED";

/**
 * 評価軸のID。
 */
const criterionIdSchema = v.pipe(v.string(), v.nonEmpty());

/**
 * 交換の確認と確定で共通の本文の項目。
 * 金額は文字列のまま検査し、十進数への変換はサーバーの`http`の層で足す。
 */
const exchangeRequestEntries = {
  sourceEvaluationCriterionId: criterionIdSchema,
  targetEvaluationCriterionId: criterionIdSchema,
  sourceAmount: v.optional(positiveAmountTextSchema),
  targetAmount: v.optional(positiveAmountTextSchema),
};

/**
 * 交換元と交換先が違う軸かを判定する。
 */
function isDifferentPair(body: {
  sourceEvaluationCriterionId: string;
  targetEvaluationCriterionId: string;
}): boolean {
  return body.sourceEvaluationCriterionId !== body.targetEvaluationCriterionId;
}

/**
 * 消費上限と希望最低受取額の、どちらか一方だけを指定したかを判定する。
 */
function hasOneAmount(body: { sourceAmount?: string; targetAmount?: string }): boolean {
  return (body.sourceAmount === undefined) !== (body.targetAmount === undefined);
}

/**
 * 交換の確認が受け付ける本文。
 * 交換元と同じ交換先は交換先の項目の誤りとし、消費上限と希望最低受取額はどちらか一方だけを受け付ける。
 * 単位の倍数・交換の可否・残高は、評価軸の現在の状態で決まるため、サーバーで検査する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1meexchangespreview
 */
export const exchangePreviewRequestSchema = v.pipe(
  v.object(exchangeRequestEntries),
  v.forward(
    v.check((body) => isDifferentPair(body), EXCHANGE_SAME_CRITERION_CODE),
    ["targetEvaluationCriterionId"],
  ),
  v.check((body) => hasOneAmount(body), EXCHANGE_AMOUNT_REQUIRED_CODE),
);

/**
 * 交換の確定が受け付ける本文。
 * 確認と同じ項目と検査に、確認で受け取った`validationHash`を加える。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1meexchanges
 */
export const exchangeCommitRequestSchema = v.pipe(
  v.object({ ...exchangeRequestEntries, validationHash: validationHashSchema }),
  v.forward(
    v.check((body) => isDifferentPair(body), EXCHANGE_SAME_CRITERION_CODE),
    ["targetEvaluationCriterionId"],
  ),
  v.check((body) => hasOneAmount(body), EXCHANGE_AMOUNT_REQUIRED_CODE),
);
