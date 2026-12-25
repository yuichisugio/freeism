import * as v from "valibot";

import { ANNOUNCEMENT_AUDIENCES, NOTIFICATION_TARGET_TYPES } from "../schemas/notifications";
import { decimalSchema } from "./decimal";
import { pageBodySchema, successBodySchema } from "./success-body";

/**
 * 本人の通知と、管理者のお知らせの応答。
 * 画面は応答を実行時に検証せず、定義から求めた型として受け取る。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#通知apiと確定処理
 */

// --------------------------------------------------

/**
 * 通知の対象。
 * `name`は送信時に受信者が閲覧できた名前とし、閲覧できなければ`null`とする。
 * アプリ全体の対象は`id`も`null`とする。
 */
const notificationTargetSchema = v.object({
  type: v.picklist(NOTIFICATION_TARGET_TYPES),
  id: v.nullable(v.string()),
  name: v.nullable(v.string()),
});

/**
 * 通知の対象の型。
 */
export type NotificationTarget = v.InferOutput<typeof notificationTargetSchema>;

/**
 * ポイントの結果の通知の、元の操作。
 */
const POINT_RESULT_OPERATIONS = [
  "DIRECT_EVALUATION",
  "SUBSTITUTION",
  "CORRECTION",
  "CLAIM",
  "TRANSFER",
  "EXCHANGE",
  "SETTLEMENT",
] as const;

/**
 * ポイントの結果の通知の、元の操作の型。
 */
export type PointResultOperation = (typeof POINT_RESULT_OPERATIONS)[number];

/**
 * お知らせの言語ごとのタイトルと本文。
 * 入力のない言語のキーは持たない。
 */
const announcementContentSchema = v.object({
  ja: v.optional(v.object({ title: v.string(), body: v.string() })),
  en: v.optional(v.object({ title: v.string(), body: v.string() })),
});

/**
 * お知らせの言語ごとのタイトルと本文の型。
 */
export type AnnouncementContent = v.InferOutput<typeof announcementContentSchema>;

/**
 * 通知の種類ごとの`detail`を持つ、本人の通知。
 * ポイントの結果の`amounts`は、評価軸IDをキー、金額の十進数文字列を値とする。
 * `title`はお知らせの言語ごとのタイトルとし、自動通知では`null`とする。
 * `entries`には、一覧と詳細で違う項目を渡す。
 */
function myNotificationSchema<TEntries extends v.ObjectEntries>(entries: TEntries) {
  const commonEntries = {
    notificationId: v.string(),
    targets: v.array(notificationTargetSchema),
    title: v.nullable(v.object({ ja: v.optional(v.string()), en: v.optional(v.string()) })),
    readAt: v.nullable(v.string()),
    createdAt: v.string(),
    ...entries,
  };
  return v.variant("notificationType", [
    v.object({ notificationType: v.literal("ANNOUNCEMENT"), detail: v.null(), ...commonEntries }),
    v.object({
      notificationType: v.literal("POINT_RESULT"),
      detail: v.object({
        operation: v.picklist(POINT_RESULT_OPERATIONS),
        amounts: v.record(v.string(), decimalSchema),
      }),
      ...commonEntries,
    }),
    v.object({
      notificationType: v.literal("ADMIN_ROLE_CHANGE"),
      detail: v.object({ change: v.picklist(["ADDED", "REMOVED"]) }),
      ...commonEntries,
    }),
    v.object({
      notificationType: v.literal("TARGET_STATUS_CHANGE"),
      detail: v.object({ status: v.picklist(["ACTIVE", "INACTIVE", "DELETED"]) }),
      ...commonEntries,
    }),
  ]);
}

/**
 * 本人の通知の一覧の1件。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1menotifications
 */
const myNotificationItemSchema = myNotificationSchema({});

/**
 * 本人の通知の一覧の1件の型。
 */
export type MyNotification = v.InferOutput<typeof myNotificationItemSchema>;

/**
 * 絞り込みによらない本人の未読の総数。
 * 通知の一覧の`meta`と、すべて既読の結果に使う。
 */
const unreadCountSchema = v.object({ unreadCount: v.pipe(v.number(), v.integer()) });

/**
 * 絞り込みによらない本人の未読の総数の型。
 */
export type UnreadCount = v.InferOutput<typeof unreadCountSchema>;

/**
 * 本人の通知の一覧の成功の本文。
 * `meta`には、ページ情報に加えて未読の総数を入れる。
 */
export const myNotificationsBodySchema = v.pipe(
  pageBodySchema(myNotificationItemSchema, unreadCountSchema.entries),
  v.metadata({ ref: "MyNotificationsBody" }),
);

/**
 * すべて既読の成功の本文。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1menotificationsread-all
 */
export const unreadCountBodySchema = v.pipe(
  successBodySchema(unreadCountSchema),
  v.metadata({ ref: "UnreadCountBody" }),
);

/**
 * 本人の通知の詳細。
 * 一覧の1件に、お知らせの言語ごとのタイトルと本文を加える。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1menotificationsnotificationid
 */
export const myNotificationDetailSchema = myNotificationSchema({
  content: v.nullable(announcementContentSchema),
});

/**
 * 本人の通知の詳細の型。
 */
export type MyNotificationDetail = v.InferOutput<typeof myNotificationDetailSchema>;

/**
 * 本人の通知の詳細の成功の本文。
 */
export const myNotificationDetailBodySchema = v.pipe(
  successBodySchema(myNotificationDetailSchema),
  v.metadata({ ref: "MyNotificationDetailBody" }),
);

/**
 * 通知1件の既読・未読の変更の結果。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1menotificationsnotificationid
 */
const notificationReadChangeSchema = v.object({
  notificationId: v.string(),
  readAt: v.nullable(v.string()),
  ...unreadCountSchema.entries,
});

/**
 * 通知1件の既読・未読の変更の結果の型。
 */
export type NotificationReadChange = v.InferOutput<typeof notificationReadChangeSchema>;

/**
 * 通知1件の既読・未読の変更の成功の本文。
 */
export const notificationReadChangeBodySchema = v.pipe(
  successBodySchema(notificationReadChangeSchema),
  v.metadata({ ref: "NotificationReadChangeBody" }),
);

// --------------------------------------------------

/**
 * お知らせの送信範囲の型。
 */
export type AnnouncementAudience = (typeof ANNOUNCEMENT_AUDIENCES)[number];

/**
 * 送信済みのお知らせの1件。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1announcements
 */
const sentAnnouncementSchema = v.object({
  announcementId: v.string(),
  audience: v.picklist(ANNOUNCEMENT_AUDIENCES),
  content: announcementContentSchema,
  senderUserId: v.string(),
  recipientCount: v.pipe(v.number(), v.integer()),
  createdAt: v.string(),
});

/**
 * 送信済みのお知らせの1件の型。
 */
export type SentAnnouncement = v.InferOutput<typeof sentAnnouncementSchema>;

/**
 * 送信済みのお知らせの一覧の成功の本文。
 */
export const sentAnnouncementsBodySchema = v.pipe(
  pageBodySchema(sentAnnouncementSchema),
  v.metadata({ ref: "SentAnnouncementsBody" }),
);

/**
 * お知らせの確認の結果。
 * `targetName`は送信者が閲覧できる対象名とし、アプリ全体では`null`とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1announcementspreview
 */
const announcementPreviewSchema = v.object({
  targetName: v.nullable(v.string()),
  recipientCount: v.pipe(v.number(), v.integer()),
  validationHash: v.string(),
});

/**
 * お知らせの確認の結果の型。
 */
export type AnnouncementPreview = v.InferOutput<typeof announcementPreviewSchema>;

/**
 * お知らせの確認の成功の本文。
 */
export const announcementPreviewBodySchema = v.pipe(
  successBodySchema(announcementPreviewSchema),
  v.metadata({ ref: "AnnouncementPreviewBody" }),
);

/**
 * お知らせの送信の結果。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1announcements
 */
const announcementSendResultSchema = v.object({
  announcementId: v.string(),
  recipientCount: v.pipe(v.number(), v.integer()),
  createdAt: v.string(),
});

/**
 * お知らせの送信の結果の型。
 */
export type AnnouncementSendResult = v.InferOutput<typeof announcementSendResultSchema>;

/**
 * お知らせの送信の成功の本文。
 */
export const announcementSendResultBodySchema = v.pipe(
  successBodySchema(announcementSendResultSchema),
  v.metadata({ ref: "AnnouncementSendResultBody" }),
);
