import { env } from "cloudflare:workers";

import {
  type NotificationType,
  type NotificationView,
  toNotificationView,
} from "../../domain/notifications/notification";

/**
 * 本人の受信通知を、作成日時の古い順にD1から読み、応答に使う形にして返す。
 * 通知の保存結果を、通知APIを通さずに確かめるために使う。
 */
export async function notificationsOf(userId: string): Promise<NotificationView[]> {
  const { results } = await env.DB.prepare(
    `SELECT id, notification_type, payload, read_at, created_at FROM notification
    WHERE user_id = ? ORDER BY created_at, id`,
  )
    .bind(userId)
    .all<{
      id: string;
      notification_type: NotificationType;
      payload: string;
      read_at: number | null;
      created_at: number;
    }>();
  return results.map((row) =>
    toNotificationView({
      id: row.id,
      notificationType: row.notification_type,
      payload: JSON.parse(row.payload),
      readAt: row.read_at,
      createdAt: row.created_at,
    }),
  );
}

/**
 * 本人のポイントの結果の通知の`detail`を、作成日時の古い順に返す。
 */
export async function pointResultsOf(userId: string) {
  return (await notificationsOf(userId))
    .filter(({ notificationType }) => notificationType === "POINT_RESULT")
    .map(({ detail }) => detail);
}
