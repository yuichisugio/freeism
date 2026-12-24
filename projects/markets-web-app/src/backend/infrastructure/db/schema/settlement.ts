import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { isEnumValue, isJson } from "../column-checks.ts";
import { auction } from "./auction.ts";
import { account, user } from "./auth.ts";

/** 落札者・購入者から除外した人と、その理由。 */
export interface RejectedUser {
  userId: string;
  reason: "INSUFFICIENT_BALANCE" | "AUTHORIZATION_UNAVAILABLE";
}

/**
 * 精算の状態と、現在のPoints要求。
 * `pointsConnectionId`が`NULL`の行を終了時の精算、値がある行を即時購入の精算とする。
 * `quantity`の更新は、マイグレーションのトリガーで拒否する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#settlement
 */
export const settlement = sqliteTable(
  "settlement",
  {
    id: text("id").primaryKey(),
    auctionId: text("auction_id")
      .notNull()
      .references(() => auction.id),
    pointsConnectionId: text("points_connection_id").references(() => account.id),
    quantity: integer("quantity"),
    idempotencyKey: text("idempotency_key").notNull(),
    sentAt: integer("sent_at", { mode: "timestamp_ms" }),
    debitedAt: integer("debited_at", { mode: "timestamp_ms" }),
    rejectedUsers: text("rejected_users", { mode: "json" })
      .$type<RejectedUser[]>()
      .notNull()
      .default([]),
    status: text("status", {
      enum: ["DEBITING", "SETTLED", "SETTLEMENT_FAILED", "FAILED_RESTORED"],
    }).notNull(),
    nextAttemptAt: integer("next_attempt_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    check("settlement_status_check", isEnumValue(table.status)),
    check("settlement_rejected_users_check", isJson(table.rejectedUsers, "array")),
    check(
      "settlement_buy_now_check",
      sql`(${table.pointsConnectionId} IS NULL) = (${table.quantity} IS NULL)`,
    ),
    check("settlement_quantity_check", sql`${table.quantity} >= 1`),
    check(
      "settlement_restored_check",
      sql`${table.status} <> 'FAILED_RESTORED' OR ${table.pointsConnectionId} IS NOT NULL`,
    ),
    check(
      "settlement_debited_at_check",
      sql`${table.debitedAt} IS NULL OR ${table.status} = 'SETTLED'`,
    ),
    uniqueIndex("settlement_idempotency_key_uidx").on(table.idempotencyKey),
    uniqueIndex("settlement_closing_auction_uidx")
      .on(table.auctionId)
      .where(sql`${table.pointsConnectionId} IS NULL`),
    index("settlement_status_next_attempt_at_idx").on(table.status, table.nextAttemptAt),
    index("settlement_auction_idx").on(table.auctionId),
    index("settlement_points_connection_idx").on(table.pointsConnectionId),
  ],
);

/**
 * 出品者と落札者が、相互に付ける評価。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#trade_review
 */
export const tradeReview = sqliteTable(
  "trade_review",
  {
    settlementId: text("settlement_id")
      .notNull()
      .references(() => settlement.id),
    winnerUserId: text("winner_user_id")
      .notNull()
      .references(() => user.id),
    reviewerUserId: text("reviewer_user_id")
      .notNull()
      .references(() => user.id),
    rating: integer("rating").notNull(),
    comment: text("comment").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    primaryKey({
      name: "trade_review_pk",
      columns: [table.settlementId, table.winnerUserId, table.reviewerUserId],
    }),
    check("trade_review_rating_check", sql`${table.rating} BETWEEN 1 AND 5`),
    index("trade_review_winner_idx").on(table.winnerUserId),
  ],
);

/**
 * 外部EC向けの落札証明のトークン。
 * 平文を保存せず、HMAC-SHA256のハッシュだけを持つ。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#auction_claim_token
 */
export const auctionClaimToken = sqliteTable(
  "auction_claim_token",
  {
    id: text("id").primaryKey(),
    settlementId: text("settlement_id")
      .notNull()
      .references(() => settlement.id),
    winnerUserId: text("winner_user_id")
      .notNull()
      .references(() => user.id),
    tokenHash: text("token_hash").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("auction_claim_token_hash_uidx").on(table.tokenHash),
    uniqueIndex("auction_claim_token_settlement_winner_uidx").on(
      table.settlementId,
      table.winnerUserId,
    ),
  ],
);
