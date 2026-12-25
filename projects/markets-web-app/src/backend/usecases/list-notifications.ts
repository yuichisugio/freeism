import { describeNotificationTarget } from "./notification-detail.ts";
import type {
  NotificationFilter,
  NotificationRepository,
} from "./ports/notification-repository.ts";
import type { PointsProvider } from "./ports/points-provider.ts";

/**
 * 本人の通知を新しい順に、絞り込みによらない未読の総数と合わせて返す。
 * 価格と数量は、1件の取得だけで返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#通知apiと確定処理
 */
export async function listNotifications(
  {
    notifications,
    pointsProviders,
  }: { notifications: NotificationRepository; pointsProviders: readonly PointsProvider[] },
  { userId, filter, page }: { userId: string; filter: NotificationFilter; page: number },
) {
  const { page: records, unreadCount } = await notifications.list(userId, { filter, page });
  return {
    page: {
      ...records,
      items: records.items.map(({ auction, providerId, ...notification }) => ({
        ...notification,
        detail: describeNotificationTarget({ auction, providerId }, pointsProviders),
      })),
    },
    unreadCount,
  };
}
