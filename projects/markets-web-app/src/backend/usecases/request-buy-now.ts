import type { AuctionRepository } from "./ports/auction-repository.ts";
import type { AuctionRooms, BuyNowRequest } from "./ports/auction-rooms.ts";
import { UseCaseError } from "./use-case-error.ts";

/**
 * 本人の即時購入を、存在を確かめたオークションのAuctionRoomへ渡す。
 * @see ./auction-room/buy-auction.ts
 */
export async function requestBuyNow(
  { auctions, auctionRooms }: { auctions: AuctionRepository; auctionRooms: AuctionRooms },
  request: BuyNowRequest,
): Promise<{ settlementId: string }> {
  if (!(await auctions.find(request.auctionId))) throw new UseCaseError("RESOURCE_NOT_FOUND");
  return auctionRooms.buyAuction(request);
}
