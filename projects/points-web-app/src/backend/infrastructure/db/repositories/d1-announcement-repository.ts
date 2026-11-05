import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import type { IdempotencyResult } from "../../../domain/idempotency/idempotency-result";
import type { AnnouncementTarget } from "../../../domain/notifications/announcement";
import type { AnnouncementAudience } from "../../../domain/notifications/notification";
import type {
  Announcement,
  AnnouncementRepository,
  AnnouncementSendOutcome,
} from "../../../usecases/ports/announcement-repository";
import { isNotNullViolation } from "../d1-errors";
import { announcement } from "../schema/notification";
import { saveIdempotencyResultQueries } from "./d1-idempotency-result-repository";
import { announcementNotificationQuery, recipientsSql } from "./d1-notification-queries";

/**
 * D1の`announcement`と`notification`へ、お知らせと受信者ごとの通知を保存し、送信済みのお知らせを読む。
 * 受信者はSQLの中で決め、数えた人数と送信時の人数の一致を同じbatchで照らす。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#管理者のお知らせの送信
 * @see ../../../http/routes/announcement-routes.worker.test.ts
 * @see ./d1-announcement-repository.worker.test.ts
 */
export class D1AnnouncementRepository implements AnnouncementRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async countRecipients(
    target: AnnouncementTarget,
    audience: AnnouncementAudience,
    at: number,
  ): Promise<number> {
    const row = await this.db.get<{ count: number }>(
      sql`SELECT count(*) AS count FROM (${recipientsSql(target, audience, at)})`,
    );
    return row.count;
  }

  /**
   * 受信者の人数が違えば、お知らせの`recipient_count`をNULLにしてbatch全体を取り消す。
   */
  async send<TData>(
    { id, target, audience, content, senderUserId, recipientCount, createdAt }: Announcement,
    result: IdempotencyResult<TData>,
  ): Promise<AnnouncementSendOutcome> {
    const counted = sql`(SELECT count(*) FROM (${recipientsSql(target, audience, createdAt)}))`;
    try {
      await this.db.batch([
        ...saveIdempotencyResultQueries(this.db, result),
        this.db.insert(announcement).values({
          id,
          targetType: target.type,
          targetId: target.type === "APP" ? null : target.id,
          audience,
          content,
          senderUserId,
          recipientCount: sql`CASE WHEN ${counted} = ${recipientCount} THEN ${recipientCount} END`,
          createdAt,
        }),
        announcementNotificationQuery(this.db, {
          announcementId: id,
          target,
          audience,
          at: createdAt,
        }),
      ]);
      return "COMMITTED";
    } catch (error) {
      if (isNotNullViolation(error, "announcement.recipient_count")) return "RECIPIENTS_CHANGED";
      throw error;
    }
  }

  async list(
    target: AnnouncementTarget,
    { page, pageSize }: { page: number; pageSize: number },
  ): Promise<{ items: Announcement[]; hasNext: boolean }> {
    // 次のページの有無を知るため、1件多く読む。
    const rows = await this.db
      .select()
      .from(announcement)
      .where(
        and(
          eq(announcement.targetType, target.type),
          target.type === "APP"
            ? isNull(announcement.targetId)
            : eq(announcement.targetId, target.id),
        ),
      )
      .orderBy(desc(announcement.createdAt), desc(announcement.id))
      .limit(pageSize + 1)
      .offset((page - 1) * pageSize);
    return {
      items: rows.slice(0, pageSize).map((row) => ({
        id: row.id,
        target,
        audience: row.audience,
        content: row.content,
        senderUserId: row.senderUserId,
        recipientCount: row.recipientCount,
        createdAt: row.createdAt,
      })),
      hasNext: rows.length > pageSize,
    };
  }
}
