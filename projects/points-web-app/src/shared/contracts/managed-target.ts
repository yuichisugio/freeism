import * as v from "valibot";

import { successBodySchema } from "./success-body";

/**
 * 評価軸・パッケージの管理の操作の応答。
 * 管理画面の作成・更新の結果とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#評価軸の作成更新削除のapi
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの管理api
 */

// --------------------------------------------------

/**
 * 作成・更新した評価軸・パッケージのIDと、保存した`version`。
 */
const targetRevisionSchema = v.object({
  id: v.string(),
  version: v.pipe(v.number(), v.integer()),
});

/**
 * 作成・更新した評価軸・パッケージのIDと`version`の型。
 */
export type TargetRevision = v.InferOutput<typeof targetRevisionSchema>;

/**
 * 評価軸・パッケージの作成・更新の成功の本文。
 */
export const targetRevisionBodySchema = v.pipe(
  successBodySchema(targetRevisionSchema),
  v.metadata({ ref: "TargetRevisionBody" }),
);
