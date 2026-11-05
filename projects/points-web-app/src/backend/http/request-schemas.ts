import * as v from "valibot";

import { findAmountTextIssue } from "../../shared/utils/amount-text";
import { parseAmount } from "../domain/money/amount";

/**
 * HTTPSのURLか。
 * `v.url()`の失敗の後にも呼ばれるため、URLとして読めない文字列は例外を投げずに`false`とする。
 */
function isHttpsUrl(text: string): boolean {
  return URL.parse(text)?.protocol === "https:";
}

/**
 * 関連URLの1件。
 * 2,048文字以下のHTTPSのURLとする。
 */
export const httpsUrlSchema = v.pipe(v.string(), v.maxLength(2_048), v.url(), v.check(isHttpsUrl));

/**
 * 評価軸・パッケージの関連URLの件数の上限。
 */
export const RELATED_URL_LIMIT = 20;

/**
 * 評価軸・パッケージの関連URL。
 * 0〜20件の、2,048文字以下のHTTPSのURLとする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#評価軸の作成更新削除
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの作成更新削除
 */
export const relatedUrlSchema = v.pipe(v.array(httpsUrlSchema), v.maxLength(RELATED_URL_LIMIT));

/**
 * 完全削除が受け付けるクエリ。
 * `expectedVersion`は、1以上の安全整数を表す十進数とする。
 */
export const deleteQuerySchema = v.object({
  expectedVersion: v.pipe(v.string(), v.regex(/^[1-9]\d*$/), v.transform(Number), v.safeInteger()),
});

/**
 * 金額の文字列。
 * 書式と桁数（小数4桁まで）を検査してから十進数へ変える。
 * 符号の条件は、使う側で足す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#金額表現
 */
export const amountSchema = v.pipe(
  v.string(),
  v.check((text) => findAmountTextIssue(text) === null),
  v.transform(parseAmount),
);

/**
 * 正の金額の文字列。
 */
export const positiveAmountSchema = v.pipe(
  amountSchema,
  v.check((amount) => amount.isGreaterThan(0)),
);

/**
 * 評価対象月。
 * UTCの年月を表す`YYYY-MM`とする。
 */
export const evaluationMonthSchema = v.pipe(v.string(), v.regex(/^\d{4}-(?:0[1-9]|1[0-2])$/));
