import type { NotificationRepository } from "./ports/notification-repository.ts";

/**
 * 本人の未読の通知を、すべて既読にする。
 * 1つの更新で未読の全件を変えるため、確定した時点の未読の総数は0になる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#通知apiと確定処理
 */
export async function markAllNotificationsRead(
  { notifications }: { notifications: NotificationRepository },
  { userId }: { userId: string },
) {
  await notifications.markAllRead(userId);
  return { unreadCount: 0 };
}
