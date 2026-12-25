import type { IdempotencyRecord } from "./idempotency-result-repository.ts";
import type { AnnouncementContent } from "./notification-repository.ts";
import type { Page } from "./page.ts";

/** 管理者が送ったお知らせ。 */
export interface Announcement {
  id: string;
  content: AnnouncementContent;
  senderUserId: string;
  createdAt: Date;
}

/** お知らせと、その送信先。 */
export interface AnnouncementRepository {
  /** 送信済みのお知らせを、新しい順に返す。 */
  list(page: number): Promise<Page<Announcement>>;
  /** 現在の送信先になる、利用中の人数を返す。 */
  countRecipients(): Promise<number>;
  /** お知らせと、確定時点の利用中の全員への通知と、操作の結果を、同じ原子処理で保存する。 */
  send(announcement: Announcement, record: IdempotencyRecord): Promise<void>;
}
