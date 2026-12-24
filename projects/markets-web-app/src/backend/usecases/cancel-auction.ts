import { findCancellationRejection } from "../domain/auction-status.ts";
import type { AuctionRepository } from "./ports/auction-repository.ts";
import { UseCaseError } from "./use-case-error.ts";

interface AuctionCancellation {
  auctionId: string;
  operator: { userId: string; isAppAdmin: boolean };
}

/**
 * 作成者か管理者が、オークションを取り消す。
 * 管理者が取り消した場合は、出品者へ知らせる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#出品の取消api
 */
export async function cancelAuction(
  dependencies: { auctions: AuctionRepository },
  cancellation: AuctionCancellation,
): Promise<{ auctionId: string; version: number }> {
  const { auctionId, operator } = cancellation;
  const { auctions } = dependencies;
  const current = await auctions.find(auctionId);
  if (!current) throw new UseCaseError("RESOURCE_NOT_FOUND");
  const rejection = findCancellationRejection(
    // 開始前のオークションには、結果を待つ即時購入がない。
    { ...current, buyNowPending: false },
    { isSeller: current.sellerUserId === operator.userId, isAppAdmin: operator.isAppAdmin },
    new Date(),
  );
  if (rejection) throw new UseCaseError(rejection);
  // TODO: 段階5で、開催中のオークションの取消をAuctionRoomの待ち行列へ渡す。
  if (current.status === "OPEN") throw new Error("Open auctions cannot be cancelled yet");

  const isCancelled = await auctions.cancelScheduled(current, {
    notifiesSeller: operator.isAppAdmin,
  });
  // 確認してから保存するまでに、編集・開始・取消があれば、最初から判定し直す。
  return isCancelled
    ? { auctionId, version: current.version + 1 }
    : cancelAuction(dependencies, cancellation);
}
