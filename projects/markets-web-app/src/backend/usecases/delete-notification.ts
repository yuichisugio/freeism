import type { NotificationRepository } from "./ports/notification-repository.ts";
import { UseCaseError } from "./use-case-error.ts";

/**
 * 本人が受け取った通知を削除する。
 * お知らせの本文と送信記録は残す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#通知の閲覧と保存
 */
export async function deleteNotification(
  { notifications }: { notifications: NotificationRepository },
  { userId, notificationId }: { userId: string; notificationId: string },
): Promise<void> {
  const isDeleted = await notifications.delete(userId, notificationId);
  if (!isDeleted) throw new UseCaseError("RESOURCE_NOT_FOUND");
}
