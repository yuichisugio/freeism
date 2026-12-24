import BigNumber from "bignumber.js";

/**
 * 計算に渡せる十進数。
 * APIと画面は十進数文字列、サーバーの計算とDBの列はBigNumberで持つ。
 */
export type Decimal = BigNumber | string;

/** 小数精度の単位。小数4桁に対応する。 */
export const AMOUNT_UNIT = "0.0001";

/**
 * 金額の書式。
 * 整数部は30桁、小数部は4桁までとし、負の値は0だけを認める。
 */
export const AMOUNT_PATTERN = /^(?:(?:0|[1-9][0-9]{0,29})(?:\.[0-9]{1,4})?|-0(?:\.0{1,4})?)$/;

/** 整数部の桁数の上限を初めて超える金額。 */
const AMOUNT_UPPER_BOUND = new BigNumber("1e30");

/** 金額を、保存と送受信に使う十進数文字列へそろえる。 */
export function normalizeAmount(amount: Decimal): string {
  return new BigNumber(amount).toFixed();
}

/** 計算で求めた0以上の金額の整数部が、桁数の上限に収まるかを判定する。 */
export function isAmountWithinLimit(amount: BigNumber): boolean {
  return amount.lt(AMOUNT_UPPER_BOUND);
}

/** 正規化した金額を、全桁を保って画面に表示する文字列にする。 */
export function formatAmount(amount: string, locale: string): string {
  return new Intl.NumberFormat(locale, {
    maximumFractionDigits: 4,
    signDisplay: "negative",
  }).format(amount as `${number}`);
}
