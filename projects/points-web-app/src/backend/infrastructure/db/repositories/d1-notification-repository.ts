import { and, desc, eq, inArray, isNotNull, isNull, type SQL, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import {
  type AnnouncementContent,
  toNotificationView,
} from "../../../domain/notifications/notification";
import type {
  NotificationPage,
  NotificationReadFilter,
  NotificationRepository,
  NotificationSearch,
  ReceivedNotification,
} from "../../../usecases/ports/notification-repository";
import { announcement, notification } from "../schema/notification";
import { adminRoleChangeQuery } from "./d1-notification-queries";

/**
 * 通知の行と、お知らせの本文の列。
 * 自動通知はお知らせを持たないため、本文を`LEFT JOIN`で読む。
 */
const receivedColumns = {
  id: notification.id,
  notificationType: notification.notificationType,
  payload: notification.payload,
  readAt: notification.readAt,
  createdAt: notification.createdAt,
  content: announcement.content,
};

/**
 * D1の`notification`から、本人の受信通知を読み書きする。
 * どの操作も`user_id`で本人の行に絞り、他人の行は存在しないものとして扱う。
 * 検索は、LIKEのパターンの50バイトの上限を避けて`instr()`で判定し、英字の大小は両辺の`lower()`でそろえる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#通知apiと確定処理
 * @see ../../../http/routes/notification-routes.worker.test.ts
 */
export class D1NotificationRepository implements NotificationRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async listOwn(search: NotificationSearch): Promise<NotificationPage> {
    const { userId, readFilter, notificationTypes, query, page, pageSize } = search;
    // 次のページの有無を知るため、1件多く読む。
    const [rows, unread] = await this.db.batch([
      selectReceivedNotifications(this.db)
        .where(
          and(
            eq(notification.userId, userId),
            readCondition(readFilter),
            notificationTypes === null
              ? undefined
              : inArray(notification.notificationType, [...notificationTypes]),
            query === null ? undefined : matchesQuery(query),
          ),
        )
        .orderBy(desc(notification.createdAt), desc(notification.id))
        .limit(pageSize + 1)
        .offset((page - 1) * pageSize),
      this.unreadCountQuery(userId),
    ]);
    return {
      items: rows.slice(0, pageSize).map(toReceivedNotification),
      hasNext: rows.length > pageSize,
      unreadCount: unread[0]!.count,
    };
  }

  async findOwn(userId: string, notificationId: string): Promise<ReceivedNotification | null> {
    const [row] = await selectReceivedNotifications(this.db).where(
      ownCondition(userId, notificationId),
    );
    return row === undefined ? null : toReceivedNotification(row);
  }

  async markOwn(
    userId: string,
    notificationId: string,
    { read, at }: { read: boolean; at: number },
  ): Promise<{ readAt: number | null; unreadCount: number } | null> {
    const [updated, unread] = await this.db.batch([
      this.db
        .update(notification)
        .set({ readAt: read ? sql`coalesce(${notification.readAt}, ${at})` : null })
        .where(ownCondition(userId, notificationId))
        .returning({ readAt: notification.readAt }),
      this.unreadCountQuery(userId),
    ]);
    const [row] = updated;
    return row === undefined ? null : { readAt: row.readAt, unreadCount: unread[0]!.count };
  }

  async markAllOwnRead(userId: string, at: number): Promise<number> {
    const [, unread] = await this.db.batch([
      this.db
        .update(notification)
        .set({ readAt: at })
        .where(and(eq(notification.userId, userId), isNull(notification.readAt))),
      this.unreadCountQuery(userId),
    ]);
    return unread[0]!.count;
  }

  async deleteOwn(userId: string, notificationId: string): Promise<boolean> {
    const deleted = await this.db
      .delete(notification)
      .where(ownCondition(userId, notificationId))
      .returning({ id: notification.id });
    return deleted.length > 0;
  }

  async saveAdminRoleChange(
    change: Parameters<NotificationRepository["saveAdminRoleChange"]>[0],
  ): Promise<void> {
    await this.db.batch([adminRoleChangeQuery(this.db, change)]);
  }

  /**
   * 本人の未読の総数を数える問い合わせ。
   */
  private unreadCountQuery(userId: string) {
    return this.db
      .select({ count: sql<number>`count(*)` })
      .from(notification)
      .where(and(eq(notification.userId, userId), isNull(notification.readAt)));
  }
}

// --------------------------------------------------

/**
 * 通知の行と、お知らせの本文を読む問い合わせを作る。
 * 条件と並び順は、使う側で足す。
 * 本人の通知の読み出しと、JSONエクスポートで使う。
 */
export function selectReceivedNotifications(db: DrizzleD1Database) {
  return db
    .select(receivedColumns)
    .from(notification)
    .leftJoin(announcement, eq(announcement.id, notification.announcementId));
}

/**
 * 本人の通知1件の条件。
 */
function ownCondition(userId: string, notificationId: string) {
  return and(eq(notification.id, notificationId), eq(notification.userId, userId));
}

/**
 * 既読状態の絞り込みの条件。
 * すべてを対象にするときは条件を付けない。
 */
function readCondition(readFilter: NotificationReadFilter): SQL | undefined {
  if (readFilter === "UNREAD") return isNull(notification.readAt);
  if (readFilter === "READ") return isNotNull(notification.readAt);
  return undefined;
}

/**
 * 通知に保存した対象名か、お知らせの各言語の件名・本文が検索語を含むという条件。
 * JSONの値だけを取り出して照合するため、キー名・種類・IDには一致しない。
 */
function matchesQuery(query: string): SQL {
  return sql`(EXISTS (
      SELECT 1 FROM json_each(${notification.payload}, '$.targets') AS target
      WHERE instr(lower(target.value ->> 'name'), lower(${query})) > 0
    ) OR EXISTS (
      SELECT 1 FROM json_each(${announcement.content}) AS language
      WHERE instr(lower(language.value ->> 'title'), lower(${query})) > 0
        OR instr(lower(language.value ->> 'body'), lower(${query})) > 0
    ))`;
}

/**
 * 読んだ行を、検証して受信通知の形にする。
 */
export function toReceivedNotification({
  content,
  ...row
}: {
  id: string;
  notificationType: ReceivedNotification["notificationType"];
  payload: unknown;
  readAt: number | null;
  createdAt: number;
  content: AnnouncementContent | null;
}): ReceivedNotification {
  return { ...toNotificationView(row), content };
}
