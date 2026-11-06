import { useQuery } from "@tanstack/react-query";

import type { MyNotification, UnreadCount } from "../../shared/contracts/notifications";
import type { PageBody } from "../../shared/contracts/success-body";
import type {
  NOTIFICATION_READ_FILTERS,
  NOTIFICATION_TYPES,
} from "../../shared/schemas/notifications";
import { useSessionUser } from "../auth/session-user";
import { apiQueryOptions } from "./api-query";

/**
 * 本人の通知の一覧の取得。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1menotifications
 */

// --------------------------------------------------

/**
 * 通知の一覧の絞り込み。
 * 既定の条件（すべて・全種類・検索なし・1ページ目）は`undefined`とし、要求に書かない。
 */
export interface NotificationConditions {
  read?: Exclude<(typeof NOTIFICATION_READ_FILTERS)[number], "ALL">;
  types?: (typeof NOTIFICATION_TYPES)[number][];
  q?: string;
  page?: number;
}

/**
 * 本人の通知の一覧の1ページの取得。
 * 既定の条件の取得は、ヘッダーの未読の総数と同じ取得結果を共有する。
 * ページ送り・絞り込みの間は、前の内容を表示し続ける。
 */
export function notificationsQueryOptions({ read, types, q, page }: NotificationConditions) {
  return apiQueryOptions<PageBody<MyNotification, UnreadCount>>({
    path: "/me/notifications",
    body: { readFilter: read, notificationTypes: types, q, page },
    access: "session",
    keepPreviousPage: true,
  });
}

/**
 * ログイン中の本人の、絞り込みによらない未読の通知の総数を返す。
 * 通知の一覧の既定の条件の取得を、一覧の画面と共有する。
 * 30秒の`staleTime`の間は取得し直さず、タブへ戻ったときと確定の後に取得し直す。
 * 未ログイン・取得前・取得の失敗では`undefined`とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#通知の閲覧と保存
 */
export function useUnreadNotificationCount(): number | undefined {
  const user = useSessionUser();
  const result = useQuery({
    ...notificationsQueryOptions({}),
    enabled: Boolean(user),
    select: (body) => body.meta.unreadCount,
  });
  return user ? result.data : undefined;
}
