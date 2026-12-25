import BigNumber from "bignumber.js";

import type { Decimal } from "./amount.ts";

interface PriceCondition {
  /** 商品1個の価格が、価格刻み何個分に当たるか。 */
  priceTickCount: Decimal;
  /** 商品1個の価格刻み。 */
  packageTick: Decimal;
  quantity: number;
}

interface ComponentWeight {
  evaluationCriterionId: string;
  weight: number;
}

export interface RequiredAmount {
  evaluationCriterionId: string;
  requiredAmount: BigNumber;
}

/** 商品1個の価格を価格刻みの個数に直し、倍数でなければ`null`を返す。 */
export function toPriceTickCount(price: Decimal, packageTick: Decimal): BigNumber | null {
  const priceTickCount = new BigNumber(price).idiv(packageTick);
  return priceTickCount.times(packageTick).eq(price) ? priceTickCount : null;
}

/** 商品1個の価格に数量を掛けた、支払いの総額を求める。 */
export function calculateTotalPrice({
  priceTickCount,
  packageTick,
  quantity,
}: PriceCondition): BigNumber {
  return new BigNumber(priceTickCount).times(packageTick).times(quantity);
}

/**
 * 支払いの総額を割合どおりに分け、評価軸ごとの必要額を求める。
 * 価格が`packageTick`の整数個分のため、割り算は必ず割り切れる。
 */
export function calculateRequiredAmounts({
  components,
  ...condition
}: PriceCondition & { components: readonly ComponentWeight[] }): RequiredAmount[] {
  const totalPrice = calculateTotalPrice(condition);
  const totalWeight = BigNumber.sum(...components.map(({ weight }) => weight));
  return components.map(({ evaluationCriterionId, weight }) => ({
    evaluationCriterionId,
    requiredAmount: totalPrice.times(weight).div(totalWeight),
  }));
}

/** 必要額に対する残高の不足額を求め、足りていれば0を返す。 */
export function calculateShortage(requiredAmount: Decimal, balance: Decimal): BigNumber {
  return BigNumber.max(new BigNumber(requiredAmount).minus(balance), 0);
}
