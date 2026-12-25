import type BigNumber from "bignumber.js";

import { fromTicks, TICKS_PER_POINT, toTicks } from "../money/amount-ticks";
import { gcd } from "../point-packages/point-package";
import type { ExchangeAmountBasis } from "../points/point-ledger-entry";

/**
 * 交換で指定した金額。
 * `SOURCE_AMOUNT`は消費してよい上限、`TARGET_AMOUNT`は受け取りたい最低額とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント交換する機能
 */
export interface ExchangeAmountInput {
  basis: ExchangeAmountBasis;
  amount: BigNumber;
}

/**
 * 交換で確定する額。
 * `unusedSourceAmount`は上限指定のときの上限の未使用額とし、希望額指定では`null`とする。
 */
export interface ExchangeQuote {
  consumedAmount: BigNumber;
  receivedAmount: BigNumber;
  unusedSourceAmount: BigNumber | null;
}

/**
 * 倍率と両軸の最小単位に合う最小の一組から、指定した金額で交換する額を求める。
 * 元の単位`s`・先の単位`t`・倍率`r`から`r * s / t`を既約の整数比`a / b`にし、一組を元`s * b`の消費・先`t * a`の受取とする。
 * 上限指定は上限以下で最大の組数、希望額指定は希望額以上になる最小の組数とし、組数が0なら`null`を返す。
 * 途中で丸めないよう、0.0001の個数（ticks）のBigIntで計算する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント交換する機能
 * @see ./exchange.test.ts
 */
export function quoteExchange({
  multiplier,
  sourceMinimumUnit,
  targetMinimumUnit,
  input,
}: {
  multiplier: BigNumber;
  sourceMinimumUnit: BigNumber;
  targetMinimumUnit: BigNumber;
  input: ExchangeAmountInput;
}): ExchangeQuote | null {
  const sourceUnit = toTicks(sourceMinimumUnit);
  const targetUnit = toTicks(targetMinimumUnit);
  // r * s / t は、ticksで (r * s) / (1ポイントのticks * t) になる。
  const numerator = toTicks(multiplier) * sourceUnit;
  const denominator = TICKS_PER_POINT * targetUnit;
  const divisor = gcd(numerator, denominator);
  const pairConsumed = sourceUnit * (denominator / divisor);
  const pairReceived = targetUnit * (numerator / divisor);
  const inputTicks = toTicks(input.amount);
  const pairs =
    input.basis === "SOURCE_AMOUNT"
      ? inputTicks / pairConsumed
      : (inputTicks + pairReceived - 1n) / pairReceived;
  if (pairs === 0n) return null;
  const consumed = pairConsumed * pairs;
  return {
    consumedAmount: fromTicks(consumed),
    receivedAmount: fromTicks(pairReceived * pairs),
    unusedSourceAmount: input.basis === "SOURCE_AMOUNT" ? fromTicks(inputTicks - consumed) : null,
  };
}
