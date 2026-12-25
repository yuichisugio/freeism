import type { WatchlistRepository } from "./ports/watchlist-repository.ts";
import { UseCaseError } from "./use-case-error.ts";

/**
 * 本人のウォッチリストへ、オークションを追加する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#一覧と詳細のapi
 */
export async function addWatchlistItem(
  { watchlist }: { watchlist: WatchlistRepository },
  { userId, auctionId }: { userId: string; auctionId: string },
): Promise<void> {
  const auctionExists = await watchlist.add(userId, auctionId);
  if (!auctionExists) throw new UseCaseError("RESOURCE_NOT_FOUND");
}
