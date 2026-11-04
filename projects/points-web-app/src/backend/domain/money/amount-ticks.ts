import BigNumber from "bignumber.js";

import { AMOUNT_FRACTION_DIGITS } from "../../../shared/utils/amount-text";
import { formatAmount } from "./amount";

/**
 * 1ポイントのticksの数。
 */
export const TICKS_PER_POINT = 10n ** BigInt(AMOUNT_FRACTION_DIGITS);

/**
 * 金額を、確定小数桁の最小の値（0.0001）の個数（ticks）にする。
 * 分配の計算は、端数を整数で比べるためticksのBigIntで行う。
 * 小数部が4桁を超える金額は、丸めずに`SyntaxError`で拒否する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#金額表現
 * @see ./amount-ticks.test.ts
 */
export function toTicks(amount: string | BigNumber): bigint {
  return BigInt(new BigNumber(amount).shiftedBy(AMOUNT_FRACTION_DIGITS).toFixed());
}

/**
 * ticksを、増減履歴や口座の集計値へ渡す計算用の金額に戻す。
 */
export function fromTicks(ticks: bigint): BigNumber {
  return new BigNumber(ticks.toString()).shiftedBy(-AMOUNT_FRACTION_DIGITS);
}

/**
 * ticksを、`formatAmount`と同じ形（指数表記と小数末尾の0を使わない十進数）の金額の文字列にする。
 */
export function formatTicks(ticks: bigint): string {
  return formatAmount(fromTicks(ticks));
}
