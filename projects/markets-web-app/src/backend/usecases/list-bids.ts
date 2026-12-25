import type { AuctionViewRepository, BidHistoryItem } from "./ports/auction-view-repository.ts";
import type { Page } from "./ports/page.ts";
import { UseCaseError } from "./use-case-error.ts";

/**
 * オークションの入札履歴を、新しい順に返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#一覧と詳細のapi
 */
export async function listBids(
  { auctionViews }: { auctionViews: AuctionViewRepository },
  { auctionId, page }: { auctionId: string; page: number },
): Promise<Page<BidHistoryItem>> {
  const bids = await auctionViews.listBids(auctionId, page);
  if (!bids) throw new UseCaseError("RESOURCE_NOT_FOUND");
  return bids;
}
