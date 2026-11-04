/**
 * 金額の整数部の最大桁数。
 * 負号と小数点は数えず、正数・負数とも同じ上限とする。
 */
export const AMOUNT_MAX_INTEGER_DIGITS = 30;

/**
 * 金額の確定小数桁数`p`。
 */
export const AMOUNT_FRACTION_DIGITS = 4;

/**
 * 半角数字と小数点だけの十進数。
 * 整数部は`0`か1〜9で始まる数字列とし、小数点を付けたら小数部を1桁以上とする。
 */
const AMOUNT_TEXT_PATTERN = /^-?(0|[1-9][0-9]*)(?:\.([0-9]+))?$/;

/**
 * 金額の文字列が満たさない条件。
 */
export type AmountTextIssue =
  | "INVALID_FORMAT"
  | "TOO_MANY_INTEGER_DIGITS"
  | "TOO_MANY_FRACTION_DIGITS";

/**
 * 入力された金額の文字列が、共通の書式と桁数を満たさない理由を返す。
 * 満たす場合は`null`を返す。
 * 小数部は末尾の0も数え、上限を超えた値を丸めずに拒否する。
 * 負数・0・最小単位の倍数かは、操作ごとの条件で別に検証する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#金額表現
 * @see ./amount-text.test.ts
 */
export function findAmountTextIssue(text: string): AmountTextIssue | null {
  const match = AMOUNT_TEXT_PATTERN.exec(text);
  if (match === null) return "INVALID_FORMAT";
  const [, integerPart = "", fractionPart = ""] = match;
  if (integerPart.length > AMOUNT_MAX_INTEGER_DIGITS) return "TOO_MANY_INTEGER_DIGITS";
  if (fractionPart.length > AMOUNT_FRACTION_DIGITS) return "TOO_MANY_FRACTION_DIGITS";
  return null;
}

/**
 * 書式を満たす金額の文字列を、保存・送受信に使う形へそろえる。
 * 小数末尾の不要な0を除き、負のゼロは`"0"`にする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#金額表現
 */
export function normalizeAmountText(text: string): string {
  const isNegative = text.startsWith("-");
  const [integerPart = "", fractionPart = ""] = (isNegative ? text.slice(1) : text).split(".");
  const significantFraction = fractionPart.replace(/0+$/, "");
  const unsigned =
    significantFraction === "" ? integerPart : `${integerPart}.${significantFraction}`;
  return isNegative && unsigned !== "0" ? `-${unsigned}` : unsigned;
}
