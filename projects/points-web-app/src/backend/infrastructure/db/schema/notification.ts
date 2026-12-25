import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

import {
  ANNOUNCEMENT_AUDIENCES,
  type AnnouncementContent,
  NOTIFICATION_TARGET_TYPES,
  NOTIFICATION_TYPES,
} from "../../../domain/notifications/notification";
import { isOneOf } from "../columns/column-checks";
import { user } from "./auth";

/**
 * 管理者のお知らせの本文と送信記録。
 * 受信者で共有する1行とし、対象には外部キーを張らず、対象の完全削除後も本文を保持する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#管理者のお知らせの送信
 */
export const announcement = sqliteTable(
  "announcement",
  {
    id: text("id").primaryKey(),
    targetType: text("target_type", { enum: NOTIFICATION_TARGET_TYPES }).notNull(),
    targetId: text("target_id"),
    audience: text("audience", { enum: ANNOUNCEMENT_AUDIENCES }).notNull(),
    content: text("content", { mode: "json" }).$type<AnnouncementContent>().notNull(),
    senderUserId: text("sender_user_id")
      .notNull()
      .references(() => user.id),
    recipientCount: integer("recipient_count").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    // 対象の送信済み一覧を新しい順に引く。
    index("announcement_target_created_at_idx").on(
      table.targetType,
      table.targetId,
      table.createdAt,
      table.id,
    ),
    check("announcement_target_type_check", isOneOf(table.targetType, NOTIFICATION_TARGET_TYPES)),
    check(
      "announcement_target_id_check",
      sql`(${table.targetType} = 'APP') = (${table.targetId} IS NULL)`,
    ),
    check("announcement_audience_check", isOneOf(table.audience, ANNOUNCEMENT_AUDIENCES)),
    check("announcement_content_check", sql`json_valid(${table.content})`),
  ],
);

/**
 * 受信者ごとの、お知らせと自動通知の受信通知。
 * 期限は設けず、本人が削除するか退会すると本人の行を削除する。
 * ポイントの結果は確定元`source_id`（冪等性の結果のIDか、訂正では契機の冪等性の結果のIDに`:CORRECTION`を付けた値）ごと・本人ごとに1行とし、続きの回は額を`payload`へ追記して未読に戻す。
 * 確定元は、冪等性の結果が期限で消えても通知を残すため、外部キーを張らない。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#通知の閲覧と保存
 */
export const notification = sqliteTable(
  "notification",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    notificationType: text("notification_type", { enum: NOTIFICATION_TYPES }).notNull(),
    announcementId: text("announcement_id").references(() => announcement.id),
    sourceId: text("source_id"),
    payload: text("payload", { mode: "json" }).notNull(),
    readAt: integer("read_at"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("notification_user_announcement_uidx")
      .on(table.userId, table.announcementId)
      .where(sql`${table.announcementId} IS NOT NULL`),
    uniqueIndex("notification_user_source_uidx")
      .on(table.userId, table.sourceId)
      .where(sql`${table.sourceId} IS NOT NULL`),
    // 本人の通知を新しい順に引く。
    index("notification_user_created_at_idx").on(table.userId, table.createdAt, table.id),
    // 本人の未読を数える。
    index("notification_user_unread_idx")
      .on(table.userId, table.createdAt)
      .where(sql`${table.readAt} IS NULL`),
    check("notification_type_check", isOneOf(table.notificationType, NOTIFICATION_TYPES)),
    check(
      "notification_announcement_check",
      sql`(${table.notificationType} = 'ANNOUNCEMENT') = (${table.announcementId} IS NOT NULL)`,
    ),
    check(
      "notification_source_check",
      sql`(${table.notificationType} = 'POINT_RESULT') = (${table.sourceId} IS NOT NULL)`,
    ),
    check("notification_payload_check", sql`json_valid(${table.payload})`),
  ],
);
