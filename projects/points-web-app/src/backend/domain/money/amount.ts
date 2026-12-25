import BigNumber from "bignumber.js";

import {
  AMOUNT_FRACTION_DIGITS,
  AMOUNT_MAX_INTEGER_DIGITS,
} from "../../../shared/utils/amount-text";

/**
 * 検証済みの十進数文字列から、計算に使う金額を作る。
 * 金額をJavaScriptの`Number`へ変換せず、十進数の全桁を保つ。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#金額表現
 * @see ./amount.test.ts
 */
export function parseAmount(text: string): BigNumber {
  return new BigNumber(text);
}

/**
 * 金額を、指数表記と小数末尾の不要な0を使わない十進数文字列にする。
 * 桁数を指定しない`toFixed()`は、負のゼロも`"0"`にする。
 */
export function formatAmount(amount: BigNumber): string {
  return amount.toFixed();
}

/**
 * 金額が最小単位の整数倍かを判定する。
 */
export function isMultipleOfUnit(amount: BigNumber, unit: BigNumber): boolean {
  return amount.modulo(unit).isZero();
}

/**
 * 金額を最小単位の整数倍へ、0方向に切り捨てる。
 * 負数は絶対値が小さくなる方向へ切り捨てる。
 */
export function truncateToUnit(amount: BigNumber, unit: BigNumber): BigNumber {
  return amount.dividedToIntegerBy(unit).times(unit);
}

/**
 * 計算結果が、整数部30桁・小数部4桁の上限に収まるかを判定する。
 * 集計後・保存前・応答前に確かめ、超えた場合はその確定単位を拒否する。
 * 0での除算などで生じたNaN・Infinityは、上限外とする。
 */
export function isWithinAmountDigits(amount: BigNumber): boolean {
  const fractionDigits = amount.decimalPlaces();
  if (fractionDigits === null) return false;
  const integerDigits = amount.abs().integerValue(BigNumber.ROUND_DOWN).toFixed().length;
  return integerDigits <= AMOUNT_MAX_INTEGER_DIGITS && fractionDigits <= AMOUNT_FRACTION_DIGITS;
}
