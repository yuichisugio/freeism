import type {
  AuctionFilter,
  AuctionSummary,
  AuctionViewRepository,
} from "./ports/auction-view-repository.ts";
import type { Page } from "./ports/page.ts";

/**
 * 条件に合うオークションを、作成日時の新しい順に返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#一覧と詳細のapi
 */
export function listAuctions(
  { auctionViews }: { auctionViews: AuctionViewRepository },
  query: { filter: AuctionFilter; page: number; viewerUserId: string | null },
): Promise<Page<AuctionSummary>> {
  return auctionViews.list(query);
}
