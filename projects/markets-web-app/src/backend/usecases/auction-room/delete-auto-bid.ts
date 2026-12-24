import { findBiddingRejection } from "../../domain/auction-status.ts";
import { calculateAutoBids } from "../../domain/auto-bid.ts";
import { rankBidders } from "../../domain/bid-standings.ts";
import { UseCaseError } from "../use-case-error.ts";
import { type AdvanceAuctionDependencies, advanceAuction } from "./advance-auction.ts";
import { describeNewBids } from "./new-bids.ts";

/**
 * 本人の自動入札の上限を消し、残る自動入札の到達額を計算し直す。
 * 設定がなければ何も変えない。
 * 終了時刻は延長しない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#自動入札
 */
export async function deleteAutoBid(
  dependencies: AdvanceAuctionDependencies,
  request: { auctionId: string; userId: string },
): Promise<void> {
  const { auctionId, userId } = request;
  const { rooms, publisher } = dependencies;
  const auction = await advanceAuction(dependencies, auctionId);
  const now = new Date();
  const rejection = findBiddingRejection(auction, now);
  if (rejection) throw new UseCaseError(rejection);

  const { bidders, bids, autoBids } = await rooms.getStandings(auctionId);
  const remainingAutoBids = autoBids.filter((autoBid) => autoBid.userId !== userId);
  if (remainingAutoBids.length === autoBids.length) return;

  const newBids = calculateAutoBids({
    bids,
    autoBids: remainingAutoBids,
    remainingQuantity: auction.remainingQuantity,
    openingBid: null,
  });
  const { change, events } = describeNewBids({
    auction,
    bidders,
    rankedBidsBefore: rankBidders(bids),
    rankedBidsAfter: rankBidders([...bids, ...newBids]),
    newBids,
    autoBids: remainingAutoBids,
  });
  const isCommitted = await rooms.commit(auction, {
    ...change,
    decidedAt: now,
    autoBid: { userId, autoBidMaxTickCount: null },
  });
  if (!isCommitted) return deleteAutoBid(dependencies, request);
  if (events.length === 0) return;
  publisher.publish({ auctionId, version: change.nextVersion, occurredAt: now, events });
}
