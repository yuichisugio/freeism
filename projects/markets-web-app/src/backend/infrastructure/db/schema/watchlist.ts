import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { auction } from "./auction.ts";
import { user } from "./auth.ts";

/**
 * 本人がウォッチリストへ追加したオークション。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#watchlist
 */
export const watchlist = sqliteTable(
  "watchlist",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    auctionId: text("auction_id")
      .notNull()
      .references(() => auction.id),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [primaryKey({ name: "watchlist_pk", columns: [table.userId, table.auctionId] })],
);
