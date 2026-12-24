import type { AuctionSummary, AuctionViewRepository } from "./ports/auction-view-repository.ts";
import type { Page } from "./ports/page.ts";

/**
 * 本人が出品したオークションを、作成日時の新しい順に返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#履歴
 */
export function listCreatedAuctions(
  { auctionViews }: { auctionViews: AuctionViewRepository },
  { viewerUserId, page }: { viewerUserId: string; page: number },
): Promise<Page<AuctionSummary>> {
  return auctionViews.listCreatedBy(viewerUserId, page);
}
