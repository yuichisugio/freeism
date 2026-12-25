import type { AuctionRepository } from "./ports/auction-repository.ts";
import type { AuctionRooms } from "./ports/auction-rooms.ts";
import { UseCaseError } from "./use-case-error.ts";

/**
 * オークションの変更の配信へ、画面をつなぐ。
 * 任意の入力からAuctionRoomを作らせないように、存在を先に確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#リアルタイム配信
 */
export async function subscribeAuctionEvents(
  { auctions, auctionRooms }: { auctions: AuctionRepository; auctionRooms: AuctionRooms },
  { auctionId, upgradeRequest }: { auctionId: string; upgradeRequest: Request },
): Promise<Response> {
  if (!(await auctions.find(auctionId))) throw new UseCaseError("RESOURCE_NOT_FOUND");
  return auctionRooms.connect(auctionId, upgradeRequest);
}
