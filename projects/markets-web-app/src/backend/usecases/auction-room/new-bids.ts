import { calculateCurrentPriceTickCount } from "../../../shared/utils/bid-ranking.ts";
import type { AutoBid, NewBid } from "../../domain/auto-bid.ts";
import type { BidderStanding } from "../../domain/bid-standings.ts";
import { findExhaustedAutoBidders, findOutbidUserIds } from "../../domain/outbid.ts";
import { calculatePackageTick } from "../../domain/point-package-components.ts";
import type { AuctionEventData } from "../ports/auction-event-publisher.ts";
import type { AuctionChange, Bidder, RoomAuction } from "../ports/auction-room-repository.ts";

/**
 * 増える入札から、一緒に保存する現在価格・`version`・通知と、購読者へ配信する出来事を求める。
 * 入札が増えなければ、`version`を進めず、配信もしない。
 */
export function describeNewBids({
  auction: { version, remainingQuantity, pointPackageComponents, buyNowPriceTickCount },
  bidders,
  rankedBidsBefore,
  rankedBidsAfter,
  newBids,
  autoBids,
}: {
  auction: RoomAuction;
  /** 今回初めて入札する人も含めた入札者。 */
  bidders: readonly Bidder[];
  rankedBidsBefore: readonly BidderStanding[];
  /** 増える入札を反映した後の順位。 */
  rankedBidsAfter: readonly BidderStanding[];
  newBids: readonly NewBid[];
  /** 今回の設定と取消を反映した後の、自動入札の設定。 */
  autoBids: readonly AutoBid[];
}): {
  change: Pick<AuctionChange, "nextVersion" | "currentPrice" | "newBids" | "notifications">;
  events: AuctionEventData[];
} {
  if (newBids.length === 0) return { change: { nextVersion: version }, events: [] };

  const currentPriceTickCount = calculateCurrentPriceTickCount({
    rankedBids: rankedBidsAfter,
    remainingQuantity,
    buyNowPriceTickCount,
  });
  const outbidUserIds = findOutbidUserIds(
    { rankedBids: rankedBidsBefore, remainingQuantity },
    { rankedBids: rankedBidsAfter, remainingQuantity },
  );
  const bidderByUserId = new Map(bidders.map((bidder) => [bidder.userId, bidder]));
  return {
    change: {
      nextVersion: version + 1,
      currentPrice: currentPriceTickCount.times(calculatePackageTick(pointPackageComponents)),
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
