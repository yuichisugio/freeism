import { and, eq, inArray, isNull, type SQL, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { nanoid } from "nanoid";

import { user } from "../schema/auth.ts";
import { notification, type NotificationTarget } from "../schema/notification.ts";

interface AutomaticNotification {
  notificationType: Exclude<(typeof notification.$inferSelect)["notificationType"], "ANNOUNCEMENT">;
  target: NotificationTarget;
  recipientUserIds: readonly string[];
  receivedAt: Date;
}

/**
 * 自動通知を、退会済みを除く宛先の全員へ作る文を返す。
 * 業務変更を保存するリポジトリが、同じ`batch()`に並べる。
 * 宛先の人数で変数と文の数が変わらないように、宛先をJSONで渡す。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#通知する出来事と送信先
 */
export function insertNotifications(
  db: DrizzleD1Database,
  { notificationType, target, recipientUserIds, receivedAt }: AutomaticNotification,
  /** 宛先の`user`の行ごとに、通知を作るかを決める条件。 */
  condition?: SQL,
) {
  const rows = JSON.stringify(recipientUserIds.map((userId) => [nanoid(), userId]));
  return db.insert(notification).select(
    db
      .select({
        id: sql<string>`recipient.value ->> 0`.as("id"),
        recipientUserId: user.id,
        notificationType: sql<typeof notificationType>`${notificationType}`.as("notification_type"),
        announcementId: sql<null>`NULL`.as("announcement_id"),
        target: sql`${JSON.stringify(target)}`.as("target"),
        readAt: sql<null>`NULL`.as("read_at"),
        createdAt: sql`${receivedAt.getTime()}`.as("created_at"),
      })
      .from(sql`json_each(${rows}) AS recipient`)
      .innerJoin(user, sql`${user.id} = recipient.value ->> 1`)
      .where(and(eq(user.profileStatus, "ACTIVE"), condition)),
  );
}

/**
 * 同じ対象の未読の通知がある宛先では、その受信日時を更新し、ない宛先にだけ通知を作る文を返す。
 */
export function insertOrRefreshNotifications(
  db: DrizzleD1Database,
  automaticNotification: AutomaticNotification,
) {
  const { notificationType, target, recipientUserIds, receivedAt } = automaticNotification;
  const isSameUnread = and(
    eq(notification.notificationType, notificationType),
    eq(notification.target, target),
    isNull(notification.readAt),
  )!;
  return [
    db
      .update(notification)
      .set({ createdAt: receivedAt })
      .where(
        and(
          inArray(
            notification.recipientUserId,
            sql`(SELECT value FROM json_each(${JSON.stringify(recipientUserIds)}))`,
          ),
          isSameUnread,
        ),
      ),
    insertNotifications(
      db,
      automaticNotification,
      sql`NOT EXISTS (SELECT 1 FROM ${notification} WHERE ${notification.recipientUserId} = ${user.id} AND ${isSameUnread})`,
    ),
  ] as const;
}
