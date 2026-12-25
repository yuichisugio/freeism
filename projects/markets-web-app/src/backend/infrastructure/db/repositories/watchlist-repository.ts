import { and, eq, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import type { WatchlistRepository } from "../../../usecases/ports/watchlist-repository.ts";
import { auction } from "../schema/auction.ts";
import { user } from "../schema/auth.ts";
import { watchlist } from "../schema/watchlist.ts";

/** D1の`watchlist`を読み書きする。 */
export class D1WatchlistRepository implements WatchlistRepository {
  readonly #db: DrizzleD1Database;

  constructor(db: DrizzleD1Database) {
    this.#db = db;
  }

  async add(userId: string, auctionId: string) {
    // オークションは物理削除しないため、存在を確かめた後に消えることはない。
    const row = await this.#db
      .select({ id: auction.id })
      .from(auction)
      .where(eq(auction.id, auctionId))
      .get();
    if (!row) return false;
    // 本人の確認の後に退会が確定していれば、追加しない。
    await this.#db
      .insert(watchlist)
      .select(
        this.#db
          .select({
            userId: user.id,
            auctionId: sql<string>`${auctionId}`.as("auction_id"),
            createdAt: sql`${Date.now()}`.as("created_at"),
          })
          .from(user)
          .where(and(eq(user.id, userId), eq(user.profileStatus, "ACTIVE"))),
      )
      .onConflictDoNothing();
    return true;
  }

  async remove(userId: string, auctionId: string) {
    await this.#db
      .delete(watchlist)
      .where(and(eq(watchlist.userId, userId), eq(watchlist.auctionId, auctionId)));
  }
}
