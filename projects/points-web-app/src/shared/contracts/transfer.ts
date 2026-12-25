import * as v from "valibot";

import { decimalSchema } from "./decimal";
import { successBodySchema } from "./success-body";

/**
 * 譲渡の確認とCSVの行で共通の項目。
 * 宛先の名前は、送信者が宛先の公開プロフィールで基本情報を閲覧できる場合だけ返す。
 * 受取人の自動分配・非公開の設定・分配先・残高は返さない。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1metransferspreview
 */
export const transferViewEntries = {
  recipient: v.object({ userId: v.string(), name: v.nullable(v.string()) }),
  evaluationCriterion: v.object({
    evaluationCriterionId: v.string(),
    name: v.string(),
    minimumUnit: decimalSchema,
  }),
  amount: decimalSchema,
  balanceAfter: decimalSchema,
};

/**
 * 譲渡の確認の内容。
 */
const transferPreviewSchema = v.object({ ...transferViewEntries, validationHash: v.string() });

/**
 * 譲渡の確認の内容の型。
 */
export type TransferPreview = v.InferOutput<typeof transferPreviewSchema>;

/**
 * 譲渡の確認の成功の本文。
 */
export const transferPreviewBodySchema = v.pipe(
  successBodySchema(transferPreviewSchema),
  v.metadata({ ref: "TransferPreviewBody" }),
);

/**
 * 確定した譲渡。
 * 受取人の自動分配の進み具合は含めない。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1metransfers
 */
const transferResultSchema = v.object({
  firstLedgerEntryId: v.string(),
  evaluationCriterionId: v.string(),
  amount: decimalSchema,
  balanceAfter: decimalSchema,
  recipientUserId: v.string(),
  createdAt: v.string(),
});

/**
 * 確定した譲渡の型。
 */
export type TransferResult = v.InferOutput<typeof transferResultSchema>;

/**
 * 譲渡の確定の成功の本文。
 */
export const transferResultBodySchema = v.pipe(
  successBodySchema(transferResultSchema),
  v.metadata({ ref: "TransferResultBody" }),
);
