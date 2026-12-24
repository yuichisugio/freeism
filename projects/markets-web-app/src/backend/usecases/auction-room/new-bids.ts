import { calculateCurrentPriceTickCount } from "../../../shared/utils/bid-ranking.ts";
import type { AutoBid, NewBid } from "../../domain/auto-bid.ts";
import type { BidderStanding } from "../../domain/bid-standings.ts";
import { findExhaustedAutoBidders, findOutbidUserIds } from "../../domain/outbid.ts";
import { calculatePackageTick } from "../../domain/point-package-components.ts";
import type { AuctionEventData } from "../ports/auction-event-publisher.ts";
import type { AuctionChange, Bidder, RoomAuction } from "../ports/auction-room-repository.ts";

/** 暫定の配分を決める、順位と残数量。 */
interface Allocation {
  rankedBids: readonly BidderStanding[];
  /** 即時購入の分を除いた販売数量。 */
  remainingQuantity: number;
}

interface BidChanges {
  auction: RoomAuction;
  /** 今回初めて入札する人も含めた入札者。 */
  bidders: readonly Bidder[];
  newBids: readonly NewBid[];
  /** 今回の設定と取消を反映した後の、自動入札の設定。 */
  autoBids: readonly AutoBid[];
}

interface DescribedChange {
  change: Pick<AuctionChange, "nextVersion" | "currentPrice" | "newBids" | "notifications">;
  events: AuctionEventData[];
}

/**
 * 増える入札から、一緒に保存する現在価格・`version`・通知と、購読者へ配信する出来事を求める。
 * 入札が増えなければ、`version`を進めず、配信もしない。
 */
export function describeNewBids({
  rankedBidsBefore,
  rankedBidsAfter,
  ...changes
}: BidChanges & {
  rankedBidsBefore: readonly BidderStanding[];
  /** 増える入札を反映した後の順位。 */
  rankedBidsAfter: readonly BidderStanding[];
}): DescribedChange {
  const { version, remainingQuantity } = changes.auction;
  if (changes.newBids.length === 0) return { change: { nextVersion: version }, events: [] };
  return describeAllocationChange({
    ...changes,
    before: { rankedBids: rankedBidsBefore, remainingQuantity },
    after: { rankedBids: rankedBidsAfter, remainingQuantity },
  });
}

/** 入札か残数量で変わる配分から、一緒に保存する内容と、増える入札の出来事を求める。 */
export function describeAllocationChange({
  auction,
  bidders,
  before,
  after,
  newBids,
  autoBids,
}: BidChanges & {
  /** 暫定の落札者から外れた人を求めるときに、比べる元の配分。 */
  before: Allocation;
  after: Allocation;
}): DescribedChange {
  const currentPriceTickCount = calculateCurrentPriceTickCount({
    ...after,
    buyNowPriceTickCount: auction.buyNowPriceTickCount,
  });
  const outbidUserIds = findOutbidUserIds(before, after);
  const bidderByUserId = new Map(bidders.map((bidder) => [bidder.userId, bidder]));
  return {
    change: {
      nextVersion: auction.version + 1,
      currentPrice: currentPriceTickCount.times(
        calculatePackageTick(auction.pointPackageComponents),
      ),
      newBids: newBids.map((bid) => ({
        ...bid,
        pointsConnectionId: bidderByUserId.get(bid.userId)!.pointsConnectionId,
      })),
      notifications: [
        { notificationType: "BID_OUTBID", recipientUserIds: outbidUserIds },
        {
          notificationType: "AUTO_BID_LIMIT_REACHED",
          recipientUserIds: findExhaustedAutoBidders({
            outbidUserIds,
            autoBids,
            currentPriceTickCount,
          }),
        },
      ],
    },
    events: newBids.map(({ userId, reachedSequence, priceTickCount, quantity, bidType }) => ({
      eventType: "BID",
      userId,
      name: bidderByUserId.get(userId)!.name,
      reachedSequence,
      priceTickCount,
      quantity,
      bidType,
    })),
  };
}
