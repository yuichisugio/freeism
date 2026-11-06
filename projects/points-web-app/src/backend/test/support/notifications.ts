import { env } from "cloudflare:workers";

import {
  type AnnouncementContent,
  type NotificationType,
  type NotificationView,
  toNotificationView,
} from "../../domain/notifications/notification";

/**
 * D1へ直接入れる通知の種類と内容。
 * お知らせは`content`の本文で、評価軸`ec_test`を対象とするお知らせの行も入れる。
 * 指定しない対象名は「テストの対象」、日時は現在時刻、既読日時は未読とする。
 */
export type NotificationSeed = {
  targetName?: string | null;
  readAt?: number | null;
  createdAt?: number;
} & (
  | { notificationType: "ANNOUNCEMENT"; content: AnnouncementContent }
  | { notificationType: Exclude<NotificationType, "ANNOUNCEMENT"> }
);

/**
 * 通知と対象の評価軸のID。
 */
const SEEDED_TARGET_ID = "ec_test";

/**
 * 本人の通知を、標準の処理を通さずにD1へ入れ、そのIDを返す。
 * 一覧の並び・絞り込み・検索の条件を、確定処理を繰り返さずに用意するために使う。
 */
export async function insertNotification(userId: string, seed: NotificationSeed): Promise<string> {
  const { targetName = "テストの対象", readAt = null, createdAt = Date.now() } = seed;
  const id = `ntf_${crypto.randomUUID()}`;
  const targets = [{ type: "EVALUATION_CRITERION", id: SEEDED_TARGET_ID, name: targetName }];
  const announcementId =
    seed.notificationType === "ANNOUNCEMENT" ? `ann_${crypto.randomUUID()}` : null;
  const sourceId = seed.notificationType === "POINT_RESULT" ? `idem_${crypto.randomUUID()}` : null;
  const detail = {
    ANNOUNCEMENT: null,
    POINT_RESULT: { operation: "TRANSFER", amountParts: [{ [SEEDED_TARGET_ID]: "1.5" }] },
    ADMIN_ROLE_CHANGE: { change: "ADDED" },
    TARGET_STATUS_CHANGE: { status: "INACTIVE" },
  }[seed.notificationType];
  await env.DB.batch([
    ...(seed.notificationType === "ANNOUNCEMENT"
      ? [
          env.DB.prepare(
            `INSERT INTO announcement (id, target_type, target_id, audience, content, sender_user_id, recipient_count, created_at)
            VALUES (?, 'EVALUATION_CRITERION', ?, 'BOTH', ?, ?, 1, ?)`,
          ).bind(announcementId, SEEDED_TARGET_ID, JSON.stringify(seed.content), userId, createdAt),
        ]
      : []),
    env.DB.prepare(
      `INSERT INTO notification (id, user_id, notification_type, announcement_id, source_id, payload, read_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id,
      userId,
      seed.notificationType,
      announcementId,
      sourceId,
      JSON.stringify({ targets, detail }),
      readAt,
      createdAt,
    ),
  ]);
  return id;
}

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
  return (await notificationsOf(userId)).flatMap((notification) =>
    notification.notificationType === "POINT_RESULT" ? [notification.detail] : [],
  );
}
