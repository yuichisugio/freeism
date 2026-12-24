import { findCancellationRejection } from "../../domain/auction-status.ts";
import { UseCaseError } from "../use-case-error.ts";
import { type AdvanceAuctionDependencies, advanceAuction } from "./advance-auction.ts";

/**
 * 管理者として、開催中のオークションを取り消し、出品者と入札者へ知らせる。
 * 入札と自動入札は残し、精算を作らない。
 * 管理者であることは、呼び出し側で確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#出品の取消api
 */
export async function cancelOpenAuction(
  dependencies: AdvanceAuctionDependencies,
  auctionId: string,
): Promise<{ auctionId: string; version: number }> {
  const { rooms, publisher } = dependencies;
  const auction = await advanceAuction(dependencies, auctionId);
  const now = new Date();
  const rejection = findCancellationRejection(auction, { isSeller: false, isAppAdmin: true }, now);
  if (rejection) throw new UseCaseError(rejection);

  const { bidders } = await rooms.getStandings(auctionId);
  const version = auction.version + 1;
  const isCommitted = await rooms.commit(auction, {
    nextVersion: version,
    decidedAt: now,
    status: "CANCELLED",
    notifications: [
      {
        notificationType: "AUCTION_CANCELLED",
        recipientUserIds: [auction.sellerUserId, ...bidders.map(({ userId }) => userId)],
      },
    ],
  });
  if (!isCommitted) return cancelOpenAuction(dependencies, auctionId);

  publisher.publish({
    auctionId,
    version,
    occurredAt: now,
    events: [{ eventType: "STATUS_CHANGED", status: "CANCELLED" }],
  });
  return { auctionId, version };
}
