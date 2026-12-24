import { findCancellationRejection } from "../domain/auction-status.ts";
import type { AuctionRepository } from "./ports/auction-repository.ts";
import type { AuctionRooms, WaitUntil } from "./ports/auction-rooms.ts";
import { UseCaseError } from "./use-case-error.ts";

interface AuctionCancellation {
  auctionId: string;
  operator: { userId: string; isAppAdmin: boolean };
}

/**
 * 作成者か管理者が、オークションを取り消す。
 * 管理者が取り消した場合は、出品者と入札者へ知らせる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#出品の取消api
 */
export async function cancelAuction(
  dependencies: { auctions: AuctionRepository; auctionRooms: AuctionRooms; waitUntil: WaitUntil },
  cancellation: AuctionCancellation,
): Promise<{ auctionId: string; version: number }> {
  const { auctionId, operator } = cancellation;
  const { auctions, auctionRooms, waitUntil } = dependencies;
  const current = await auctions.find(auctionId);
  if (!current) throw new UseCaseError("RESOURCE_NOT_FOUND");
  const rejection = findCancellationRejection(
    // 開始前のオークションには、結果を待つ即時購入がない。
    // 開催中のオークションでは、AuctionRoomが確かめる。
    { ...current, buyNowPending: false },
    { isSeller: current.sellerUserId === operator.userId, isAppAdmin: operator.isAppAdmin },
    new Date(),
  );
  if (rejection) throw new UseCaseError(rejection);
  // 入札や終了と順番に処理するため、開催中のオークションはAuctionRoomで取り消す。
  if (current.status === "OPEN") return auctionRooms.cancelOpenAuction(auctionId);

  const isCancelled = await auctions.cancelScheduled(current, {
    notifiesSeller: operator.isAppAdmin,
  });
  // 確認してから保存するまでに、編集・開始・取消があれば、最初から判定し直す。
  if (!isCancelled) return cancelAuction(dependencies, cancellation);
  waitUntil(auctionRooms.notifyCancelled(auctionId));
  return { auctionId, version: current.version + 1 };
}
