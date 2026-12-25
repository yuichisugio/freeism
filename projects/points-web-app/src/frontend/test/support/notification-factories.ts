import type { MyNotificationDetail } from "../../../shared/contracts/notifications";

/**
 * 通知の画面のテストで使う、本人の通知の応答の値。
 */

// --------------------------------------------------

/**
 * 評価軸`criterion_1`への、日英のタイトルと本文を持つお知らせの通知を作る。
 * 既定は未読とし、`overrides`で項目を上書きする。
 */
export function announcementNotification(
  overrides: Partial<Extract<MyNotificationDetail, { notificationType: "ANNOUNCEMENT" }>> = {},
): MyNotificationDetail {
  return {
    notificationId: "notification_1",
    notificationType: "ANNOUNCEMENT",
    targets: [{ type: "EVALUATION_CRITERION", id: "criterion_1", name: "開発" }],
    detail: null,
    title: { ja: "メンテナンスのお知らせ", en: "Maintenance" },
    content: {
      ja: {
        title: "メンテナンスのお知らせ",
        body: "明日は停止します。\n詳しくは https://example.com/info を見てください。",
      },
      en: { title: "Maintenance", body: "We will stop tomorrow." },
    },
    readAt: null,
    createdAt: "2026-05-01T09:30:00.000Z",
    ...overrides,
  };
}

/**
 * 評価軸`criterion_1`・`criterion_2`の、直接評価によるポイントの結果の通知を作る。
 * 既定は既読とする。
 */
export function pointResultNotification(
  overrides: Partial<Extract<MyNotificationDetail, { notificationType: "POINT_RESULT" }>> = {},
): MyNotificationDetail {
  return {
    notificationId: "notification_2",
    notificationType: "POINT_RESULT",
    targets: [
      { type: "EVALUATION_CRITERION", id: "criterion_1", name: "開発" },
      { type: "EVALUATION_CRITERION", id: "criterion_2", name: null },
    ],
    detail: {
      operation: "DIRECT_EVALUATION",
      amounts: { criterion_1: "100", criterion_2: "-2.5" },
    },
    title: null,
    content: null,
    readAt: "2026-05-02T00:00:00.000Z",
    createdAt: "2026-05-01T08:00:00.000Z",
    ...overrides,
  };
}

/**
 * 評価軸`criterion_1`の管理者に追加された通知を作る。
 * 既定は既読とし、`overrides`で対象や変更を上書きする。
 */
export function adminRoleChangeNotification(
  overrides: Partial<Extract<MyNotificationDetail, { notificationType: "ADMIN_ROLE_CHANGE" }>> = {},
): MyNotificationDetail {
  return {
    notificationId: "notification_3",
    notificationType: "ADMIN_ROLE_CHANGE",
    targets: [{ type: "EVALUATION_CRITERION", id: "criterion_1", name: "開発" }],
    detail: { change: "ADDED" },
    title: null,
    content: null,
    readAt: "2026-05-02T00:00:00.000Z",
    createdAt: "2026-05-01T07:00:00.000Z",
    ...overrides,
  };
}

/**
 * OAuthクライアント`client_1`の利用が停止された通知を作る。
 * 既定は既読とし、`overrides`で対象や状態を上書きする。
 */
export function targetStatusChangeNotification(
  overrides: Partial<
    Extract<MyNotificationDetail, { notificationType: "TARGET_STATUS_CHANGE" }>
  > = {},
): MyNotificationDetail {
  return {
    notificationId: "notification_4",
    notificationType: "TARGET_STATUS_CHANGE",
    targets: [{ type: "OAUTH_CLIENT", id: "client_1", name: "Markets" }],
    detail: { status: "INACTIVE" },
    title: null,
    content: null,
    readAt: "2026-05-02T00:00:00.000Z",
    createdAt: "2026-05-01T06:00:00.000Z",
    ...overrides,
  };
}
