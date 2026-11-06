import type { NOTIFICATION_TARGET_TYPES } from "../schemas/notifications";

/**
 * 本人の通知と、管理者のお知らせの応答の型。
 * 画面は応答を実行時に検証せず、この型として受け取る。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#通知apiと確定処理
 */

// --------------------------------------------------

/**
 * 通知の対象。
 * `name`は送信時に受信者が閲覧できた名前とし、閲覧できなければ`null`とする。
 * アプリ全体の対象は`id`も`null`とする。
 */
export interface NotificationTarget {
  type: (typeof NOTIFICATION_TARGET_TYPES)[number];
  id: string | null;
  name: string | null;
}

/**
 * ポイントの結果の通知の、元の操作。
 */
export type PointResultOperation =
  | "DIRECT_EVALUATION"
  | "SUBSTITUTION"
  | "CORRECTION"
  | "CLAIM"
  | "TRANSFER"
  | "EXCHANGE"
  | "SETTLEMENT";

/**
 * 通知の種類ごとの`detail`。
 * ポイントの結果の`amounts`は、評価軸IDをキー、金額の十進数文字列を値とする。
 */
type NotificationDetailOfType =
  | { notificationType: "ANNOUNCEMENT"; detail: null }
  | {
      notificationType: "POINT_RESULT";
      detail: { operation: PointResultOperation; amounts: Record<string, string> };
    }
  | { notificationType: "ADMIN_ROLE_CHANGE"; detail: { change: "ADDED" | "REMOVED" } }
  | {
      notificationType: "TARGET_STATUS_CHANGE";
      detail: { status: "ACTIVE" | "INACTIVE" | "DELETED" };
    };

/**
 * お知らせの言語ごとのタイトルと本文。
 * 入力のない言語のキーは持たない。
 */
export type AnnouncementContent = Partial<Record<"ja" | "en", { title: string; body: string }>>;

/**
 * 本人の通知の一覧の1件。
 * `title`はお知らせの言語ごとのタイトルとし、自動通知では`null`とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1menotifications
 */
export type MyNotification = NotificationDetailOfType & {
  notificationId: string;
  targets: NotificationTarget[];
  title: Partial<Record<"ja" | "en", string>> | null;
  readAt: string | null;
  createdAt: string;
};

/**
 * 本人の通知の詳細。
 * 一覧の1件に、お知らせの言語ごとのタイトルと本文を加える。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1menotificationsnotificationid
 */
export type MyNotificationDetail = MyNotification & { content: AnnouncementContent | null };

/**
 * 絞り込みによらない本人の未読の総数。
 * 通知の一覧の`meta`と、すべて既読の結果に使う。
 */
export interface UnreadCount {
  unreadCount: number;
}

/**
 * 通知1件の既読・未読の変更の結果。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1menotificationsnotificationid
 */
export interface NotificationReadChange {
  notificationId: string;
  readAt: string | null;
  unreadCount: number;
}

// --------------------------------------------------

/**
 * お知らせの送信範囲。
 */
export type AnnouncementAudience = "CO_ADMINS" | "RELATED_USERS" | "BOTH";

/**
 * 送信済みのお知らせの1件。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1announcements
 */
export interface SentAnnouncement {
  announcementId: string;
  audience: AnnouncementAudience;
  content: AnnouncementContent;
  senderUserId: string;
  recipientCount: number;
  createdAt: string;
}

/**
 * お知らせの確認の結果。
 * `targetName`は送信者が閲覧できる対象名とし、アプリ全体では`null`とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1announcementspreview
 */
export interface AnnouncementPreview {
  targetName: string | null;
  recipientCount: number;
  validationHash: string;
}

/**
 * お知らせの送信の結果。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1announcements
 */
export interface AnnouncementSendResult {
  announcementId: string;
  recipientCount: number;
  createdAt: string;
}
