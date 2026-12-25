import * as v from "valibot";

import { positiveAmountTextSchema, validationHashSchema } from "./common";

/**
 * 譲渡の確認と確定で共通の本文の項目。
 * 金額は文字列のまま検査し、十進数への変換はサーバーの`http`の層で足す。
 * 単位の倍数・宛先の可否・残高は、評価軸と利用者の現在の状態で決まるため、サーバーで検査する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1metransferspreview
 */
const transferRequestEntries = {
  evaluationCriterionId: v.pipe(v.string(), v.nonEmpty()),
  amount: positiveAmountTextSchema,
  recipientUserId: v.pipe(v.string(), v.nonEmpty()),
};

/**
 * 譲渡の確認が受け付ける本文。
 */
export const transferPreviewRequestSchema = v.object(transferRequestEntries);

/**
 * 譲渡の確定が受け付ける本文。
 * 確認と同じ項目に、確認で受け取った`validationHash`を加える。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1metransfers
 */
export const transferCommitRequestSchema = v.object({
  ...transferRequestEntries,
  validationHash: validationHashSchema,
});
