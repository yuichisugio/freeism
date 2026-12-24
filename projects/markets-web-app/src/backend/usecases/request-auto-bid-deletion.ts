import type { AuctionRepository } from "./ports/auction-repository.ts";
import type { AuctionRooms } from "./ports/auction-rooms.ts";
import { UseCaseError } from "./use-case-error.ts";

/**
 * 本人の自動入札の取消を、存在を確かめたオークションのAuctionRoomへ渡す。
 * @see ./auction-room/delete-auto-bid.ts
 */
export async function requestAutoBidDeletion(
  { auctions, auctionRooms }: { auctions: AuctionRepository; auctionRooms: AuctionRooms },
  request: { auctionId: string; userId: string },
): Promise<void> {
  if (!(await auctions.find(request.auctionId))) throw new UseCaseError("RESOURCE_NOT_FOUND");
  await auctionRooms.deleteAutoBid(request);
}
