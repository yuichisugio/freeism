import BigNumber from "bignumber.js";

import { isAmountWithinLimit } from "../../shared/utils/amount.ts";
import { calculateMinimumPriceTickCount } from "../../shared/utils/bid-ranking.ts";
import { calculateTotalPrice } from "../../shared/utils/price.ts";
import { type AutoBid, type NewBid, calculateAutoBids } from "./auto-bid.ts";
import { type Bid, rankBidders } from "./bid-standings.ts";

/** 利用者が送った入札。 */
interface BidOrder {
  userId: string;
  quantity: number;
  /** 手動の価格。上限だけを送った場合は`null`とする。 */
  priceTickCount: BigNumber | null;
}

export type BidRejection = "INVALID_QUANTITY" | "BID_TOO_LOW" | "INVALID_PRICE_TICK";

/**
 * 数量・価格・自動入札の上限が、入札を受理する条件を満たさない理由を求める。
 * 条件を満たす場合は`null`を返す。
 *
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md 入札API
 */
export function findBidRejection({
  auction: { quantity: auctionQuantity, remainingQuantity, packageTick },
  bids,
  currentAutoBidMaxTickCount,
  order: { userId, quantity, priceTickCount, autoBidMaxTickCount },
}: {
  auction: {
    /** 販売数量。 */
    quantity: number;
    /** 即時購入の分を除いた販売数量。 */
    remainingQuantity: number;
    packageTick: BigNumber;
  };
  /** オークションの入札。`reachedSequence`の昇順に並べて渡す。 */
  bids: readonly Bid[];
  /** 入札者が設定済みの、自動入札の上限。設定していなければ`null`とする。 */
  currentAutoBidMaxTickCount: BigNumber | null;
  order: BidOrder & {
    /** 自動入札の上限。手動の価格だけを送った場合は`null`とする。 */
    autoBidMaxTickCount: BigNumber | null;
  };
}): BidRejection | null {
  const rankedBids = rankBidders(bids);
  const currentQuantity = rankedBids.find((bid) => bid.userId === userId)?.quantity ?? 0;
  if (quantity > auctionQuantity || quantity < currentQuantity) return "INVALID_QUANTITY";

  const minimumTickCount = calculateMinimumPriceTickCount({
    rankedBids,
    remainingQuantity,
    userId,
  });
  if (priceTickCount?.lt(minimumTickCount)) return "BID_TOO_LOW";
  if (autoBidMaxTickCount?.lt(priceTickCount ?? minimumTickCount)) return "INVALID_PRICE_TICK";

  // 上限は手動の価格を下回らないため、上限が送られたら上限だけを確かめる。
  // 送られなければ手動の価格が必ずあり、設定済みの上限もそのまま使われる。
  const highestTickCount =
    autoBidMaxTickCount ?? BigNumber.max(priceTickCount!, currentAutoBidMaxTickCount ?? 0);
  const highestTotalPrice = calculateTotalPrice({
    priceTickCount: highestTickCount,
    packageTick,
    quantity,
  });
  return isAmountWithinLimit(highestTotalPrice) ? null : "INVALID_PRICE_TICK";
}

/**
 * 受理した入札と、それによる自動入札の増額から、記録する入札と本人の現在の入札額を求める。
 *
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md 自動入札
 */
export function placeBid({
  bids,
  autoBids,
  remainingQuantity,
  order: { userId, quantity, priceTickCount },
}: {
  /** オークションの入札。`reachedSequence`の昇順に並べて渡す。 */
  bids: readonly Bid[];
  /** 送られた上限を反映した後の、自動入札の設定。 */
  autoBids: readonly AutoBid[];
  /** 即時購入の分を除いた販売数量。 */
  remainingQuantity: number;
  order: BidOrder;
}): { newBids: NewBid[]; acceptedPriceTickCount: BigNumber } {
  const currentBid = bids.findLast((bid) => bid.userId === userId);
  const manualBids: NewBid[] = priceTickCount
    ? [
        {
          userId,
          quantity,
          priceTickCount,
          reachedSequence: (bids.at(-1)?.reachedSequence ?? 0) + 1,
          bidType: "MANUAL",
        },
      ]
    : [];
  // 数量を変えずに上限だけを送った人は、額が上がるときだけ新しい入札を作る。
  const openingBid =
    priceTickCount || currentBid?.quantity === quantity
      ? null
      : {
          userId,
          quantity,
          priceTickCount: calculateMinimumPriceTickCount({
            rankedBids: rankBidders(bids),
            remainingQuantity,
            userId,
          }),
        };

  const newBids = [
    ...manualBids,
    ...calculateAutoBids({
      bids: [...bids, ...manualBids],
      autoBids,
      remainingQuantity,
      openingBid,
    }),
  ];
  const acceptedBid = newBids.findLast((bid) => bid.userId === userId) ?? currentBid!;
  return { newBids, acceptedPriceTickCount: acceptedBid.priceTickCount };
}
