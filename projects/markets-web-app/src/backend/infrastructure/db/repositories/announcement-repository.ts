import { count, desc, eq, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { urlAlphabet } from "nanoid";

import type {
  Announcement,
  AnnouncementRepository,
} from "../../../usecases/ports/announcement-repository.ts";
import type { IdempotencyRecord } from "../../../usecases/ports/idempotency-result-repository.ts";
import { pageWindow, toPage } from "../pagination.ts";
import { user } from "../schema/auth.ts";
import { announcement, notification } from "../schema/notification.ts";
import { saveIdempotencyResult } from "./idempotency-result-repository.ts";

const NANO_ID_LENGTH = 21;

/** お知らせの送信先とする、利用中の人を表す条件。ログイン停止中の人を含む。 */
const isRecipient = eq(user.profileStatus, "ACTIVE");

/** D1の`announcement`を読み、お知らせを全員へ送る。 */
export class D1AnnouncementRepository implements AnnouncementRepository {
  readonly #db: DrizzleD1Database;

  constructor(db: DrizzleD1Database) {
    this.#db = db;
  }

  async list(page: number) {
    const { limit, offset } = pageWindow(page);
    const rows = await this.#db
      .select()
      .from(announcement)
      .orderBy(desc(announcement.createdAt), desc(sql`${announcement}.rowid`))
      .limit(limit)
      .offset(offset);
    return toPage(rows, page);
  }

  async countRecipients() {
    const [row] = await this.#db.select({ recipientCount: count() }).from(user).where(isRecipient);
    return row!.recipientCount;
  }

  async send(newAnnouncement: Announcement, record: IdempotencyRecord) {
    await this.#db.batch([
      this.#db.insert(announcement).values(newAnnouncement),
      this.#db.insert(notification).select(
        this.#db
          .select({
            id: randomNanoId().as("id"),
            recipientUserId: user.id,
            notificationType: sql<"ANNOUNCEMENT">`'ANNOUNCEMENT'`.as("notification_type"),
            announcementId: sql<string>`${newAnnouncement.id}`.as("announcement_id"),
            target: sql<null>`NULL`.as("target"),
            readAt: sql<null>`NULL`.as("read_at"),
            createdAt: sql`${newAnnouncement.createdAt.getTime()}`.as("created_at"),
          })
          .from(user)
          .where(isRecipient),
      ),
      ...saveIdempotencyResult(this.#db, record),
    ]);
  }
}

// --------------------------------------------------

/**
 * 行ごとに異なる標準Nano IDを、SQLの中で作る式を返す。
 * 送信先を確定時に1つの文で決めるため、Workerで人数分のIDを用意できないためである。
 * 標準の文字の種類は64個のため、乱数の下位6ビットで1文字を選ぶ。
 */
function randomNanoId() {
  const character = sql.raw(`substr('${urlAlphabet}', (random() & 63) + 1, 1)`);
  return sql<string>`${sql.join(Array(NANO_ID_LENGTH).fill(character), sql` || `)}`;
}
