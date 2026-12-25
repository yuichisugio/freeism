import BigNumber from "bignumber.js";

import type { Decimal } from "./amount.ts";

/** 入札者1人の現在の入札。 */
export interface CurrentBid {
  userId: string;
  priceTickCount: Decimal;
  quantity: number;
}

interface Ranking {
  /** 順位の順に並べた、入札者ごとの現在の入札。 */
  rankedBids: readonly CurrentBid[];
  /** 即時購入の分を除いた販売数量。 */
  remainingQuantity: number;
}

/**
 * 新しい入札を、順位の順に並んだ現在の入札へ反映する。
 * 同じ額なら、先に到達した人を上の順位にする。
 */
export function applyBidToRanking<T extends CurrentBid>(rankedBids: readonly T[], bid: T): T[] {
  const priceTickCount = new BigNumber(bid.priceTickCount);
  const isAlreadyReached = rankedBids.some(
    (current) =>
      current.userId === bid.userId &&
      current.quantity === bid.quantity &&
      priceTickCount.eq(current.priceTickCount),
  );
  if (isAlreadyReached) return [...rankedBids];

  const others = rankedBids.filter(({ userId }) => userId !== bid.userId);
  const higherCount = others.filter((other) => priceTickCount.lte(other.priceTickCount)).length;
  return others.toSpliced(higherCount, 0, bid);
}

/** 順位の高い人から希望数量を割り当て、残りが足りない人には残っている分だけを割り当てる。 */
export function allocateQuantities<T extends { quantity: number }>(
  rankedBids: readonly T[],
  remainingQuantity: number,
): { bid: T; allocatedQuantity: number }[] {
  let unallocatedQuantity = remainingQuantity;
  return rankedBids.map((bid) => {
    const allocatedQuantity = Math.min(bid.quantity, unallocatedQuantity);
    unallocatedQuantity -= allocatedQuantity;
    return { bid, allocatedQuantity };
  });
}

/** 販売数量が埋まっている場合に、暫定の最後の落札者の入札額を求める。 */
function findLastWinningPriceTickCount({ rankedBids, remainingQuantity }: Ranking) {
  let allocatedQuantity = 0;
  const lastWinningBid = rankedBids.find((bid) => {
    allocatedQuantity += bid.quantity;
    return allocatedQuantity >= remainingQuantity;
  });
  return lastWinningBid && new BigNumber(lastWinningBid.priceTickCount);
}

/** 暫定の配分で決まる1個当たりの現在価格を、価格刻みの個数で求める。 */
export function calculateCurrentPriceTickCount({
  buyNowPriceTickCount,
  ...ranking
}: Ranking & { buyNowPriceTickCount: Decimal | null }): BigNumber {
  // 残数量が0になるのは即時購入だけなので、即決価格は必ずある。
  if (ranking.remainingQuantity === 0) return new BigNumber(buyNowPriceTickCount!);
  return findLastWinningPriceTickCount(ranking) ?? new BigNumber(0);
}

/**
 * 利用者の入札を受理できる最低の価格を、価格刻みの個数で求める。
 * 販売数量が埋まっていれば現在価格より1単位高い額とし、自分の現在の入札額は下回らない。
 */
export function calculateMinimumPriceTickCount({
  userId,
  ...ranking
}: Ranking & { userId: string }): BigNumber {
  const currentBid = ranking.rankedBids.find((bid) => bid.userId === userId);
  return BigNumber.max(
    findLastWinningPriceTickCount(ranking)?.plus(1) ?? 0,
    currentBid?.priceTickCount ?? 0,
  );
}
