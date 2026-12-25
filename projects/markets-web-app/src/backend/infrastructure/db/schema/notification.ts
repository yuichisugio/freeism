import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

import type {
  AnnouncementContent,
  NotificationTarget,
} from "../../../usecases/ports/notification-repository.ts";
import { isEnumValue, isJson } from "../column-checks.ts";
import { user } from "./auth.ts";

export type { AnnouncementContent, NotificationTarget };

/**
 * 管理者が送ったお知らせの本文と送信記録。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#announcement
 */
export const announcement = sqliteTable(
  "announcement",
  {
    id: text("id").primaryKey(),
    content: text("content", { mode: "json" }).$type<AnnouncementContent>().notNull(),
    senderUserId: text("sender_user_id")
      .notNull()
      .references(() => user.id),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [check("announcement_content_check", isJson(table.content, "object"))],
);

/**
 * 本人ごとの受信通知と既読日時。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#notification
 */
export const notification = sqliteTable(
  "notification",
  {
    id: text("id").primaryKey(),
    recipientUserId: text("recipient_user_id")
      .notNull()
      .references(() => user.id),
    notificationType: text("notification_type", {
      enum: [
        "ANNOUNCEMENT",
        "BID_OUTBID",
        "AUTO_BID_LIMIT_REACHED",
        "AUCTION_CLOSED",
        "AUCTION_WON",
        "AUCTION_LOST",
        "AUCTION_SETTLED",
        "AUCTION_CANCELLED",
        "SETTLEMENT_FAILED",
        "BUY_NOW_SETTLED",
        "BUY_NOW_FAILED",
        "POINTS_REAUTH_REQUIRED",
        "REVIEW_RECEIVED",
      ],
    }).notNull(),
    announcementId: text("announcement_id").references(() => announcement.id),
    target: text("target", { mode: "json" }).$type<NotificationTarget>(),
    readAt: integer("read_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    check("notification_type_check", isEnumValue(table.notificationType)),
    check("notification_target_json_check", isJson(table.target, "object")),
    // お知らせは`announcementId`だけ、自動通知は`target`だけを持つ。
    check(
      "notification_subject_check",
      sql`(${table.notificationType} = 'ANNOUNCEMENT') = (${table.announcementId} IS NOT NULL) AND (${table.notificationType} = 'ANNOUNCEMENT') = (${table.target} IS NULL)`,
    ),
    uniqueIndex("notification_announcement_recipient_uidx").on(
      table.announcementId,
      table.recipientUserId,
    ),
    index("notification_recipient_created_at_idx").on(table.recipientUserId, table.createdAt),
  ],
);
