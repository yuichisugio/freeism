import type { AnnouncementTarget } from "../../domain/notifications/announcement";
import type {
  AdminRoleChange,
  AnnouncementContent,
  NotificationType,
  NotificationView,
} from "../../domain/notifications/notification";

/**
 * 既読状態の絞り込み。
 */
export type NotificationReadFilter = "ALL" | "UNREAD" | "READ";

/**
 * 本人の通知の1ページを読む条件。
 * `notificationTypes`・`query`が`null`なら、その条件で絞り込まない。
 */
export interface NotificationSearch {
  userId: string;
  readFilter: NotificationReadFilter;
  notificationTypes: readonly NotificationType[] | null;
  query: string | null;
  page: number;
  pageSize: number;
}

/**
 * 本人の受信通知の1件。
 * `content`はお知らせの言語ごとのタイトルと本文とし、自動通知では`null`とする。
 */
export type ReceivedNotification = NotificationView & { content: AnnouncementContent | null };

/**
 * 本人の通知の1ページと、絞り込みによらない本人の未読の総数。
 */
export interface NotificationPage {
  items: ReceivedNotification[];
  hasNext: boolean;
  unreadCount: number;
}

/**
 * 本人の受信通知の読み書きと、管理者の変更の通知の保存先。
 * 本人以外の通知は、存在しないものとして扱う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知apiと確定処理
 */
export interface NotificationRepository {
  /**
   * 条件に合う本人の通知を新しい順に並べ、指定したページと未読の総数を返す。
   */
  listOwn(search: NotificationSearch): Promise<NotificationPage>;

  /**
   * 本人の通知を1件返す。
   * なければ`null`を返す。
   */
  findOwn(userId: string, notificationId: string): Promise<ReceivedNotification | null>;

  /**
   * 本人の通知1件の既読・未読を変え、既読日時と未読の総数を返す。
   * 既読の通知を既読にしても、最初の既読日時を保つ。
   * 通知がなければ`null`を返す。
   */
  markOwn(
    userId: string,
    notificationId: string,
    change: { read: boolean; at: number },
  ): Promise<{ readAt: number | null; unreadCount: number } | null>;

  /**
   * 本人の未読の通知をすべて既読にし、未読の総数を返す。
   */
  markAllOwnRead(userId: string, at: number): Promise<number>;

  /**
   * 本人の通知1件を削除し、削除したかを返す。
   */
  deleteOwn(userId: string, notificationId: string): Promise<boolean>;

  /**
   * 管理者の追加・解除を、変更された本人へ通知する。
   * 対象の名前は、変更後の権限で本人が閲覧できるときだけ入れる。
   */
  saveAdminRoleChange(change: {
    userId: string;
    target: AnnouncementTarget;
    change: AdminRoleChange;
    at: number;
  }): Promise<void>;
}
