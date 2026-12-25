import * as v from "valibot";

import { successBodySchema } from "./success-body";

/**
 * 表示できる人物の項目。
 */
const shownPersonEntries = {
  hidden: v.literal(false),
  userId: v.string(),
  name: v.string(),
};

/**
 * 応答で示す人物。
 * 表示できない人物（プロフィール全体か基本情報区画が非公開の人物）は、名前とユーザーIDを隠す。
 * 隠す人物は余分な項目を拒み、名前やIDが漏れていないことを確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionid
 */
export const personSchema = v.variant("hidden", [
  v.object(shownPersonEntries),
  v.strictObject({ hidden: v.literal(true) }),
]);

/**
 * 応答で示す人物の型。
 */
export type Person = v.InferOutput<typeof personSchema>;

/**
 * 管理者の1人。
 * 人物に、管理者へ追加した日時を加える。
 */
export const adminSchema = v.variant("hidden", [
  v.object({ ...shownPersonEntries, addedAt: v.string() }),
  v.strictObject({ hidden: v.literal(true), addedAt: v.string() }),
]);

/**
 * 管理者の1人の型。
 */
export type Admin = v.InferOutput<typeof adminSchema>;

/**
 * 評価軸・パッケージの管理者の追加の成功の本文。
 */
export const adminBodySchema = v.pipe(
  successBodySchema(adminSchema),
  v.metadata({ ref: "AdminBody" }),
);
