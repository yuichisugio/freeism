import type { WatchlistRepository } from "./ports/watchlist-repository.ts";

/**
 * 本人のウォッチリストから、オークションを外す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#一覧と詳細のapi
 */
export function removeWatchlistItem(
  { watchlist }: { watchlist: WatchlistRepository },
  { userId, auctionId }: { userId: string; auctionId: string },
): Promise<void> {
  return watchlist.remove(userId, auctionId);
}
