import * as v from "valibot";

/**
 * HTTPSのURLか。
 */
function isHttpsUrl(text: string): boolean {
  return new URL(text).protocol === "https:";
}

/**
 * 評価軸・パッケージの関連URL。
 * 0〜20件の、2,048文字以下のHTTPSのURLとする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#評価軸の作成更新削除
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの作成更新削除
 */
export const relatedUrlSchema = v.pipe(
  v.array(v.pipe(v.string(), v.maxLength(2_048), v.url(), v.check(isHttpsUrl))),
  v.maxLength(20),
);

/**
 * 完全削除が受け付けるクエリ。
 * `expectedVersion`は、1以上の安全整数を表す十進数とする。
 */
export const deleteQuerySchema = v.object({
  expectedVersion: v.pipe(v.string(), v.regex(/^[1-9]\d*$/), v.transform(Number), v.safeInteger()),
});
