import type { AnnouncementContent } from "../../domain/notifications/notification";
import { toRfc3339 } from "../../domain/time/rfc3339";
import type {
  NotificationRepository,
  NotificationSearch,
  ReceivedNotification,
} from "../ports/notification-repository";
import { UsecaseError } from "../usecase-error";

/**
 * 型の組のそれぞれから、指定した項目を除く。
 * 通知の種類と`detail`の組を保つため、標準の`Omit`を組ごとに使う。
 */
type DistributiveOmit<T, TKey extends PropertyKey> = T extends unknown ? Omit<T, TKey> : never;

/**
 * 本人の通知の一覧の1件の表示。
 * `title`はお知らせの言語ごとのタイトルとし、自動通知では`null`とする。
 */
export type NotificationListItem = DistributiveOmit<
  ReceivedNotification,
  "content" | "readAt" | "createdAt"
> & {
  title: Partial<Record<keyof AnnouncementContent, string>> | null;
  readAt: string | null;
  createdAt: string;
};

/**
 * 本人の通知の詳細の表示。
 */
export type NotificationDetail = NotificationListItem & { content: AnnouncementContent | null };

// --------------------------------------------------

/**
 * 本人の通知を新しい順に絞り込み、指定したページと、絞り込みによらない未読の総数を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1menotifications
 * @see ../../http/routes/notification-routes.worker.test.ts
 */
export async function listMyNotifications(
  notifications: NotificationRepository,
  search: NotificationSearch,
): Promise<{ items: NotificationListItem[]; hasNext: boolean; unreadCount: number }> {
  const { items, hasNext, unreadCount } = await notifications.listOwn(search);
  return {
    items: items.map(describeNotification),
    hasNext,
    unreadCount,
  };
}

/**
 * 本人の通知を1件返す。
 * 他人の通知と存在しない通知は`RESOURCE_NOT_FOUND`とし、取得だけでは既読にしない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1menotificationsnotificationid
 * @see ../../http/routes/notification-routes.worker.test.ts
 */
export async function getMyNotification(
  notifications: NotificationRepository,
  { userId, notificationId }: { userId: string; notificationId: string },
): Promise<NotificationDetail> {
  const found = await notifications.findOwn(userId, notificationId);
  if (found === null) throw new UsecaseError("RESOURCE_NOT_FOUND");
  return describeNotificationDetail(found);
}

/**
 * 受信通知を、応答に使う詳細の形にする。
 * 通知の詳細と、JSONエクスポートで使う。
 */
export function describeNotificationDetail(found: ReceivedNotification): NotificationDetail {
  return { ...describeNotification(found), content: found.content };
}

/**
 * 本人の通知1件の既読・未読を変え、既読日時と未読の総数を返す。
 * 既読の通知を既読にしても最初の既読日時を保ち、他人の通知と存在しない通知は`RESOURCE_NOT_FOUND`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1menotificationsnotificationid
 * @see ../../http/routes/notification-routes.worker.test.ts
 */
export async function updateMyNotification(
  notifications: NotificationRepository,
  {
    userId,
    notificationId,
    read,
    now,
  }: { userId: string; notificationId: string; read: boolean; now: number },
): Promise<{ notificationId: string; readAt: string | null; unreadCount: number }> {
  const marked = await notifications.markOwn(userId, notificationId, { read, at: now });
  if (marked === null) throw new UsecaseError("RESOURCE_NOT_FOUND");
  return {
    notificationId,
    readAt: marked.readAt === null ? null : toRfc3339(marked.readAt),
    unreadCount: marked.unreadCount,
  };
}

/**
 * 本人の未読の通知をすべて既読にし、未読の総数を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1menotificationsread-all
 * @see ../../http/routes/notification-routes.worker.test.ts
 */
export async function markAllMyNotificationsRead(
  notifications: NotificationRepository,
  { userId, now }: { userId: string; now: number },
): Promise<{ unreadCount: number }> {
  return { unreadCount: await notifications.markAllOwnRead(userId, now) };
}

/**
 * 本人の通知1件を削除する。
 * 共有のお知らせの本文と送信記録は残し、他人の通知と存在しない通知は`RESOURCE_NOT_FOUND`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#delete-apiv1menotificationsnotificationid
 * @see ../../http/routes/notification-routes.worker.test.ts
 */
export async function deleteMyNotification(
  notifications: NotificationRepository,
  { userId, notificationId }: { userId: string; notificationId: string },
): Promise<void> {
  if (!(await notifications.deleteOwn(userId, notificationId))) {
    throw new UsecaseError("RESOURCE_NOT_FOUND");
  }
}

// --------------------------------------------------

/**
 * 受信通知を、応答に使う一覧の1件の形にする。
 * 自動通知の文言は画面で組み立てるため、タイトルはお知らせだけが持つ。
 */
function describeNotification({
  content,
  readAt,
  createdAt,
  ...notification
}: ReceivedNotification): NotificationListItem {
  return {
    ...notification,
    title:
      content === null
        ? null
        : Object.fromEntries(
            Object.entries(content).map(([language, { title }]) => [language, title]),
          ),
    readAt: readAt === null ? null : toRfc3339(readAt),
    createdAt: toRfc3339(createdAt),
  };
}
