import type { IdempotencyResult } from "../../domain/idempotency/idempotency-result";
import type { AnnouncementTarget } from "../../domain/notifications/announcement";
import type {
  AnnouncementAudience,
  AnnouncementContent,
} from "../../domain/notifications/notification";

/**
 * 送信したお知らせ。
 */
export interface Announcement {
  id: string;
  target: AnnouncementTarget;
  audience: AnnouncementAudience;
  content: AnnouncementContent;
  senderUserId: string;
  recipientCount: number;
  createdAt: number;
}

/**
 * 送信の結果。
 * `RECIPIENTS_CHANGED`は、数えた後に受信者の人数が変わったために、何も確定しなかった場合とする。
 */
export type AnnouncementSendOutcome = "COMMITTED" | "RECIPIENTS_CHANGED";

/**
 * お知らせの受信者の数え上げ・送信・送信済み一覧の保存先。
 * 受信者は、対象と送信範囲から重複なく選び、退会済みを除いてログイン停止中を含める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#管理者のお知らせの送信
 */
export interface AnnouncementRepository {
  /**
   * 時刻`at`の関係で決まる受信者の人数を返す。
   */
  countRecipients(
    target: AnnouncementTarget,
    audience: AnnouncementAudience,
    at: number,
  ): Promise<number>;

  /**
   * お知らせ・受信者ごとの通知・冪等性の結果を1回のbatchで確定する。
   * 送信日時の受信者の人数が`announcement.recipientCount`と違えば、何も確定しない。
   */
  send<TData>(
    announcement: Announcement,
    result: IdempotencyResult<TData>,
  ): Promise<AnnouncementSendOutcome>;

  /**
   * 対象の送信済みのお知らせを新しい順に並べ、指定したページを返す。
   */
  list(
    target: AnnouncementTarget,
    page: { page: number; pageSize: number },
  ): Promise<{ items: Announcement[]; hasNext: boolean }>;
}
