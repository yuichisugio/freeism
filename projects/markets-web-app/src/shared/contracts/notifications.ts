import * as v from "valibot";

import { listAuctionsRequestSchema } from "./auctions.ts";
import { boundedArray, pageRequestSchema } from "./requests.ts";
import { decimalSchema, timestampSchema } from "./values.ts";

/**
 * 本人の通知の一覧・詳細と、既読の変更。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#通知apiと確定処理
 */

const NOTIFICATION_TYPES = [
  "ANNOUNCEMENT",
  "BID_OUTBID",
  "AUTO_BID_LIMIT_REACHED",
  "AUCTION_CLOSED",
  "AUCTION_WON",
  "AUCTION_LOST",
  "AUCTION_SETTLED",
  "AUCTION_CANCELLED",
  "SETTLEMENT_FAILED",
  "BUY_NOW_SETTLED",
  "BUY_NOW_FAILED",
  "POINTS_REAUTH_REQUIRED",
  "REVIEW_RECEIVED",
] as const;

const notificationTypeSchema = v.picklist(NOTIFICATION_TYPES);

const unreadCountSchema = v.pipe(
  v.number(),
  v.integer(),
  v.description("Number of all unread notifications of the user, regardless of the filters."),
);

// --------------------------------------------------

/** 一覧の絞り込みと検索の条件。 */
export const listNotificationsRequestSchema = v.object({
  readFilter: v.optional(v.picklist(["ALL", "UNREAD", "READ"]), "ALL"),
  notificationTypes: v.optional(
    v.pipe(
      boundedArray(notificationTypeSchema, { minLength: 1, maxLength: NOTIFICATION_TYPES.length }),
      v.checkItems((type, index, types) => types.indexOf(type) === index, "DUPLICATED"),
    ),
  ),
  // 検索語の条件は、オークションの一覧と同じとする。
  q: listAuctionsRequestSchema.entries.q,
  ...pageRequestSchema.entries,
});

export const updateNotificationRequestSchema = v.object({ read: v.boolean() });

// --------------------------------------------------

/** お知らせの、言語ごとのタイトルと本文。入力した言語だけを持つ。 */
export const announcementContentResponseSchema = v.object({
  ja: v.optional(v.object({ title: v.string(), body: v.string() })),
  en: v.optional(v.object({ title: v.string(), body: v.string() })),
});

/** 一覧の1件。 */
export const notificationSchema = v.object({
  notificationId: v.string(),
  notificationType: notificationTypeSchema,
  title: v.pipe(
    v.nullable(v.object({ ja: v.optional(v.string()), en: v.optional(v.string()) })),
    v.description("Title of the announcement for each language. Null for other notifications."),
  ),
  target: v.pipe(
    v.nullable(
      v.object({
        auctionId: v.optional(v.string()),
        settlementId: v.optional(v.string()),
        winnerUserId: v.optional(v.string()),
        pointsConnectionId: v.optional(v.string()),
      }),
    ),
    v.description(
      "IDs of what the notification is about, depending on the type. Null for an announcement.",
    ),
  ),
  detail: v.pipe(
    v.nullable(
      v.object({
        auctionTitle: v.optional(v.string()),
        providerDisplayName: v.optional(v.string()),
      }),
    ),
    v.description("Current names to show, depending on the type. Null for an announcement."),
  ),
  readAt: v.pipe(v.nullable(timestampSchema), v.description("Null if unread.")),
  createdAt: timestampSchema,
});

export type Notification = v.InferOutput<typeof notificationSchema>;

/** 本人の未読の総数。一覧の`meta`と、まとめて既読にした結果で返す。 */
export const unreadNotificationsSchema = v.object({ unreadCount: unreadCountSchema });

export type UnreadNotifications = v.InferOutput<typeof unreadNotificationsSchema>;

/** 価格と数量、お知らせの本文を加えた1件。 */
export const notificationDetailSchema = v.object({
  ...notificationSchema.entries,
  detail: v.pipe(
    v.nullable(
      v.object({
        auctionTitle: v.optional(v.string()),
        providerDisplayName: v.optional(v.string()),
        currentPrice: v.optional(decimalSchema),
        quantity: v.optional(v.pipe(v.number(), v.integer())),
        unitPrice: v.optional(v.pipe(decimalSchema, v.description("Price per item."))),
      }),
    ),
    v.description("Current values to show, depending on the type. Null for an announcement."),
  ),
  content: v.pipe(
    v.nullable(announcementContentResponseSchema),
    v.description("Title and body of the announcement for each language. Null for other types."),
  ),
});

export type NotificationDetail = v.InferOutput<typeof notificationDetailSchema>;

// --------------------------------------------------

export const notificationReadStateSchema = v.object({
  notificationId: v.string(),
  readAt: v.pipe(
    v.nullable(timestampSchema),
    v.description("When the notification was first read. Null if unread."),
  ),
  ...unreadNotificationsSchema.entries,
});

export type NotificationReadState = v.InferOutput<typeof notificationReadStateSchema>;
