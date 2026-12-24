import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { isEnumValue } from "../column-checks.ts";
import { tickCount } from "../decimal-columns.ts";
import { auction } from "./auction.ts";
import { account, user } from "./auth.ts";

/**
 * 追記専用の入札のイベント。
 * 更新・削除と、`OPEN`でないオークションへの追加は、マイグレーションのトリガーで拒否する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#bid
 */
export const bid = sqliteTable(
  "bid",
  {
    auctionId: text("auction_id")
      .notNull()
      .references(() => auction.id),
    pointsConnectionId: text("points_connection_id")
      .notNull()
      .references(() => account.id),
    bidType: text("bid_type", { enum: ["MANUAL", "AUTO"] }).notNull(),
    quantity: integer("quantity").notNull(),
    priceTickCount: tickCount("price_tick_count").notNull(),
    reachedSequence: integer("reached_sequence").notNull(),
    bidAt: integer("bid_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    primaryKey({ name: "bid_pk", columns: [table.auctionId, table.reachedSequence] }),
    check("bid_type_check", isEnumValue(table.bidType)),
    check("bid_quantity_check", sql`${table.quantity} >= 1`),
    index("bid_auction_connection_sequence_idx").on(
      table.auctionId,
      table.pointsConnectionId,
      table.reachedSequence,
    ),
    index("bid_points_connection_idx").on(table.pointsConnectionId),
  ],
);

/**
 * 自動入札の上限。
 * `updatedAt`は、上限を先に設定した人を決めるため、上限を変えたときだけ更新する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#auto_bid
 */
export const autoBid = sqliteTable(
  "auto_bid",
  {
    auctionId: text("auction_id")
      .notNull()
      .references(() => auction.id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    autoBidMaxTickCount: tickCount("auto_bid_max_tick_count").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [primaryKey({ name: "auto_bid_pk", columns: [table.auctionId, table.userId] })],
);
