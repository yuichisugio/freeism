import type BigNumber from "bignumber.js";

import { type CurrentBid, allocateQuantities } from "../../shared/utils/bid-ranking.ts";
import type { AutoBid } from "./auto-bid.ts";

/** 暫定の配分を決める、順位と残数量。 */
interface Allocation {
  /** 順位の順に並べた、入札者ごとの現在の入札。 */
  rankedBids: readonly CurrentBid[];
  /** 即時購入の分を除いた販売数量。 */
  remainingQuantity: number;
}

/**
 * 暫定の落札者から外れた人を求める。
 * 割り当てが一部だけ減った人は、落札者に残るため含めない。
 *
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md 通知する出来事と送信先
 */
export function findOutbidUserIds(before: Allocation, after: Allocation): string[] {
  const winnersAfter = new Set(findProvisionalWinners(after));
  return findProvisionalWinners(before).filter((userId) => !winnersAfter.has(userId));
}

/** 暫定の落札者から外れた人のうち、自動入札の上限では落札者に戻れない人を求める。 */
export function findExhaustedAutoBidders({
  outbidUserIds,
  autoBids,
  currentPriceTickCount,
}: {
  outbidUserIds: readonly string[];
  autoBids: readonly AutoBid[];
  currentPriceTickCount: BigNumber;
}): string[] {
  const outbid = new Set(outbidUserIds);
  return autoBids
    .filter(
      ({ userId, autoBidMaxTickCount }) =>
        outbid.has(userId) && autoBidMaxTickCount.lt(currentPriceTickCount.plus(1)),
    )
    .map(({ userId }) => userId);
}

// --------------------------------------------------

function findProvisionalWinners({ rankedBids, remainingQuantity }: Allocation): string[] {
  return allocateQuantities(rankedBids, remainingQuantity)
    .filter(({ allocatedQuantity }) => allocatedQuantity > 0)
    .map(({ bid }) => bid.userId);
}
