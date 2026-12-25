import type BigNumber from "bignumber.js";

/** 価格へ到達した、1件の入札。 */
export interface Bid {
  userId: string;
  priceTickCount: BigNumber;
  quantity: number;
  /** オークション内で、その価格へ到達した順序。 */
  reachedSequence: number;
}

/** 入札者1人の現在の入札と、現在の希望数量で価格へ到達してきた記録。 */
export interface BidderStanding extends Bid {
  /** 現在の希望数量での入札。到達した順に並べる。 */
  reachedBids: readonly Bid[];
}

/**
 * 入札者ごとの現在の入札を、順位の順に並べる。
 * 同じ入札額なら、現在の希望数量でその額へ先に到達した人を上の順位にする。
 *
 * @param bids オークションの入札。`reachedSequence`の昇順に並べて渡す。
 */
export function rankBidders(bids: readonly Bid[]): BidderStanding[] {
  return [...Map.groupBy(bids, ({ userId }) => userId).values()]
    .map((bidderBids) => {
      const { userId, priceTickCount, quantity } = bidderBids.at(-1)!;
      const reachedBids = bidderBids.filter((bid) => bid.quantity === quantity);
      const reachedSequence = findReachedSequence(reachedBids, priceTickCount);
      return { userId, priceTickCount, quantity, reachedSequence, reachedBids };
    })
    .toSorted(compareBids);
}

/** 高い額へ、同じ額なら先に到達した入札を前に並べるための比較関数。 */
export function compareBids(a: Bid, b: Bid): number {
  return b.priceTickCount.comparedTo(a.priceTickCount)! || a.reachedSequence - b.reachedSequence;
}

/** 現在の入札額以下の価格について、その額以上に初めて入札した順序を求める。 */
export function findReachedSequence(
  reachedBids: readonly Bid[],
  priceTickCount: BigNumber,
): number {
  return reachedBids.find((bid) => bid.priceTickCount.gte(priceTickCount))!.reachedSequence;
}
