import BigNumber from "bignumber.js";

import { allocateQuantities } from "../../shared/utils/bid-ranking.ts";
import { type Bid, findReachedSequence, rankBidders } from "./bid-standings.ts";

export interface Winner {
  userId: string;
  /** 落札数量。 */
  quantity: number;
  /** 1個当たりの落札価格が、価格刻み何個分に当たるか。 */
  priceTickCount: BigNumber;
}

/**
 * 終了時点の入札から、落札者・落札数量・落札価格を順位の順に求める。
 *
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md 落札
 */
export function calculateWinners({
  bids,
  remainingQuantity,
  excludedUserIds,
}: {
  /** オークションの入札。`reachedSequence`の昇順に並べて渡す。 */
  bids: readonly Bid[];
  /** 即時購入の分を除いた販売数量。 */
  remainingQuantity: number;
  /** 認可無効か残高不足で、落札者から除外した利用者。 */
  excludedUserIds: readonly string[];
}): Winner[] {
  const candidates = rankBidders(bids.filter(({ userId }) => !excludedUserIds.includes(userId)));
  const allocations = allocateQuantities(candidates, remainingQuantity);
  // 順位の順に並んでいるため、希望数量が残った最初の人が、一番高い額へ先に到達したギリギリ落選者になる。
  const marginalLoser = allocations.find(
    ({ bid, allocatedQuantity }) => allocatedQuantity < bid.quantity,
  )?.bid;

  return allocations
    .filter(({ allocatedQuantity }) => allocatedQuantity > 0)
    .map(({ bid, allocatedQuantity }) => {
      const winner = { userId: bid.userId, quantity: allocatedQuantity };
      if (!marginalLoser) return { ...winner, priceTickCount: new BigNumber(0) };

      const { priceTickCount, reachedSequence } = marginalLoser;
      const isReachedLater = findReachedSequence(bid.reachedBids, priceTickCount) > reachedSequence;
      return {
        ...winner,
        priceTickCount: isReachedLater ? priceTickCount.plus(1) : priceTickCount,
      };
    });
}
