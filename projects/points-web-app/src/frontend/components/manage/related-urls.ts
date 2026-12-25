import * as v from "valibot";

import { httpsUrlSchema, RELATED_URL_LIMIT } from "../../../shared/schemas/managed-target";

/**
 * 評価軸・パッケージのフォームの、関連URLの入力。
 * 1行に1つのURLを書く複数行の入力とし、空行を除いた行の一覧にする。
 * 誤りは入力欄に示すため、行ごとではなく入力全体の誤りのコードとする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸の作成更新削除
 */

// --------------------------------------------------

/**
 * 関連URLが多すぎる誤りのコード。
 */
const RELATED_URL_TOO_MANY_CODE = "RELATED_URL_TOO_MANY";

/**
 * HTTPSのURLでない行がある誤りのコード。
 */
const RELATED_URL_INVALID_CODE = "RELATED_URL_INVALID";

/**
 * 関連URLの複数行の入力を、空行と前後の空白を除いたURLの一覧にする。
 */
function urlLinesOf(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/**
 * 関連URLの複数行の入力の検証。
 * サーバーと同じ件数の上限とURLの検査を使う。
 */
export const relatedUrlTextSchema = v.pipe(
  v.string(),
  v.transform(urlLinesOf),
  v.check((urls) => urls.length <= RELATED_URL_LIMIT, RELATED_URL_TOO_MANY_CODE),
  v.check((urls) => urls.every((url) => v.is(httpsUrlSchema, url)), RELATED_URL_INVALID_CODE),
);

/**
 * 関連URLの一覧を、フォームの複数行の入力にする。
 */
export function relatedUrlTextOf(urls: readonly string[]): string {
  return urls.join("\n");
}
