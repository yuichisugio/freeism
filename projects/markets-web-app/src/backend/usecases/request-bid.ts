import type { AuctionRepository } from "./ports/auction-repository.ts";
import type { AcceptedBid, AuctionRooms, BidRequest } from "./ports/auction-rooms.ts";
import { UseCaseError } from "./use-case-error.ts";

/**
 * 本人の入札を、存在を確かめたオークションのAuctionRoomへ渡す。
 * 受理の条件は、AuctionRoomの待ち行列の中で確かめる。
 * @see ./auction-room/place-bid.ts
 */
export async function requestBid(
  { auctions, auctionRooms }: { auctions: AuctionRepository; auctionRooms: AuctionRooms },
  request: BidRequest,
): Promise<AcceptedBid> {
  if (!(await auctions.find(request.auctionId))) throw new UseCaseError("RESOURCE_NOT_FOUND");
  return auctionRooms.placeBid(request);
}
