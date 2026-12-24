import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import { useEffect } from "react";
import type * as v from "valibot";

import type {
  listNotificationsRequestSchema,
  Notification,
  UnreadNotifications,
} from "../../shared/contracts/notifications.ts";
import { useViewer } from "../auth/viewer.tsx";
import { pageQuery } from "./api-query.ts";

/** 通知の一覧の条件。既定の値と同じ条件は省く。 */
type NotificationConditions = v.InferInput<typeof listNotificationsRequestSchema>;

/**
 * 本人の通知の一覧。
 * 共通ヘッダーの未読件数と取得結果を共有するため、既定の条件（すべて・1ページ目）では`{}`を渡す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#通知の閲覧と保存
 */
export function notificationsQuery(conditions: NotificationConditions = {}) {
  return queryOptions({
    ...pageQuery<Notification, UnreadNotifications>("session", "/me/notifications", conditions),
    // 新着は、タブに戻ったときに必ず取得し直す。
    refetchOnWindowFocus: "always",
  });
}

/** 未読件数。通知を取得しない未ログインと退会済みの本人、取得の前は`0`とする。 */
export function useUnreadCount(): number {
  const viewer = useViewer();
  const { data } = useQuery({
    ...notificationsQuery(),
    enabled: viewer.status === "user" && !viewer.user.isClosed,
  });
  return data?.meta.unreadCount ?? 0;
}

/**
 * 画面を移ったときに、古くなった未読件数を取り直す。
 * ヘッダーは画面を移っても表示し続け、標準の再取得が動かないためである。
 */
export function useUnreadCountRefresh() {
  const queryClient = useQueryClient();
  const pathname = useLocation({ select: (location) => location.pathname });
  useEffect(() => {
    void queryClient.refetchQueries({
      queryKey: notificationsQuery().queryKey,
      type: "active",
      stale: true,
    });
  }, [pathname, queryClient]);
}
