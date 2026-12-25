import type { NotificationRepository } from "./ports/notification-repository.ts";
import { UseCaseError } from "./use-case-error.ts";

/**
 * 本人の通知1件を、既読か未読に変える。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#通知apiと確定処理
 */
export async function updateNotification(
  { notifications }: { notifications: NotificationRepository },
  { userId, notificationId, read }: { userId: string; notificationId: string; read: boolean },
) {
  const updated = await notifications.setRead(userId, notificationId, read);
  if (!updated) throw new UseCaseError("RESOURCE_NOT_FOUND");
  return { notificationId, ...updated };
}
