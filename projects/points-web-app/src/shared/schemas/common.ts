import * as v from "valibot";

import { findAmountTextIssue } from "../utils/amount-text";

/**
 * 件数の上限を、要素を検証する前に検査する配列。
 * 上限を超えると要素を検証せず、上限の誤り1件だけを返す。
 * `message`には、上限の誤りの業務のコードを指定できる。
 */
export function boundedArray<TItem extends v.GenericSchema>(
  item: TItem,
  maxLength: number,
  message?: string,
) {
  // 件数だけを見る先の段も、`v.pipe()`で前の段の出力と繋げられるよう、入力の型は要素の配列とする。
  const lengthStage = v.array(v.unknown()) as v.GenericSchema<v.InferInput<TItem>[], unknown[]>;
  return v.pipe(lengthStage, v.maxLength(maxLength, message), v.array(item));
}

/**
 * IDの長さの上限。
 * 保存先が作るID（21〜32文字）を受け、多数のIDを1つの引数で渡す読み出しがD1の値の上限（2MB）に収まる長さとする。
 */
const ID_LENGTH_LIMIT = 64;

/**
 * 本文で対象を指すID。
 * 1〜64文字とする。
 */
export const idSchema = v.pipe(v.string(), v.nonEmpty(), v.maxLength(ID_LENGTH_LIMIT));

// --------------------------------------------------

/**
 * 金額の文字列の書式・桁数の誤りのコード。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 */
const INVALID_AMOUNT_CODE = "INVALID_AMOUNT";

/**
 * 0以下の金額を正の金額の項目へ入れた誤りのコード。
 */
const AMOUNT_NOT_POSITIVE_CODE = "AMOUNT_NOT_POSITIVE";

/**
 * 金額の文字列。
 * 半角の十進数の書式と桁数（整数部30桁・小数部4桁まで）を検査し、文字列のまま返す。
 * 符号の条件は、使う側で足す。
 * 十進数への変換は、サーバーの`http`の層で足す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#金額表現
 */
export const amountTextSchema = v.pipe(
  v.string(),
  v.check((text) => findAmountTextIssue(text) === null, INVALID_AMOUNT_CODE),
);

/**
 * 正の金額の文字列。
 * 書式を満たした文字列は、負号がなく0以外の数字を含めば正とする。
 * 書式の誤りは書式の誤りだけとし、正でない誤りを重ねない。
 */
export const positiveAmountTextSchema = v.pipe(
  amountTextSchema,
  v.check(
    (text) => findAmountTextIssue(text) !== null || (!text.startsWith("-") && /[1-9]/.test(text)),
    AMOUNT_NOT_POSITIVE_CODE,
  ),
);

/**
 * 確認の応答で受け取り、確定の要求で送り返す確認内容の検証値。
 * SHA-256の16進数64文字とする。
 */
export const validationHashSchema = v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/));
