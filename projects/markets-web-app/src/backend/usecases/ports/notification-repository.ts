import type BigNumber from "bignumber.js";

import type { Page } from "./page.ts";

export type NotificationType =
  | "ANNOUNCEMENT"
  | "BID_OUTBID"
  | "AUTO_BID_LIMIT_REACHED"
  | "AUCTION_CLOSED"
  | "AUCTION_WON"
  | "AUCTION_LOST"
  | "AUCTION_SETTLED"
  | "AUCTION_CANCELLED"
  | "SETTLEMENT_FAILED"
  | "BUY_NOW_SETTLED"
  | "BUY_NOW_FAILED"
  | "POINTS_REAUTH_REQUIRED"
  | "REVIEW_RECEIVED";

/**
 * 通知の対象のID。
 * 持つ項目は、通知の種類ごとに決まる。
 */
export type NotificationTarget = Partial<
  Record<"auctionId" | "settlementId" | "winnerUserId" | "pointsConnectionId", string>
>;

/** お知らせの、言語ごとのタイトルと本文。 */
export type AnnouncementContent = Partial<Record<"ja" | "en", { title: string; body: string }>>;

/** 本人が受け取った通知と、対象の現在の値。 */
export interface NotificationRecord {
  notificationId: string;
  notificationType: NotificationType;
  /** お知らせの、言語ごとのタイトル。自動通知では`null`とする。 */
  title: Partial<Record<"ja" | "en", string>> | null;
  /** お知らせでは`null`とする。 */
  target: NotificationTarget | null;
  readAt: Date | null;
  createdAt: Date;
  /** オークションか精算を対象とする通知の、オークション。ほかの通知では`null`とする。 */
  auction: { title: string; currentPrice: BigNumber } | null;
  /** 本人のPoints連携を対象とする通知の、接続先。ほかの通知では`null`とする。 */
  providerId: string | null;
}

/** 一覧の絞り込み。指定のない項目では絞り込まない。 */
export interface NotificationFilter {
  readFilter: "ALL" | "UNREAD" | "READ";
  notificationTypes?: readonly NotificationType[];
  /** お知らせのどれかの言語の、タイトルか本文に含まれる文字列。 */
  q?: string;
}

/**
 * 本人が受け取った通知の保存先。
 * 他人の通知は、存在しない通知と同じに扱う。
 */
export interface NotificationRepository {
  /** 条件に合う通知を受信日時の新しい順に、条件によらない未読の総数と合わせて返す。 */
  list(
    recipientUserId: string,
    query: { filter: NotificationFilter; page: number },
  ): Promise<{ page: Page<NotificationRecord>; unreadCount: number }>;
  /** お知らせの本文を加えて返す。自動通知の`content`は`null`とする。 */
  find(
    recipientUserId: string,
    notificationId: string,
  ): Promise<(NotificationRecord & { content: AnnouncementContent | null }) | undefined>;
  /** 既読・未読を変える。既読の通知を既読にしても、最初の既読日時を保つ。 */
  setRead(
    recipientUserId: string,
    notificationId: string,
    read: boolean,
  ): Promise<{ readAt: Date | null; unreadCount: number } | undefined>;
  /** 本人の未読の通知を、すべて既読にする。 */
  markAllRead(recipientUserId: string): Promise<void>;
  /** 通知を削除し、削除した通知があったかを返す。 */
  delete(recipientUserId: string, notificationId: string): Promise<boolean>;
}
