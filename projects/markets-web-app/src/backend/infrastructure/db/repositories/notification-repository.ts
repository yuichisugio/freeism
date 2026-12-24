import { and, count, desc, eq, inArray, isNotNull, isNull, or, type SQL, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import type {
  NotificationFilter,
  NotificationRepository,
  NotificationTarget,
} from "../../../usecases/ports/notification-repository.ts";
import { pageWindow, toPage } from "../pagination.ts";
import { auction } from "../schema/auction.ts";
import { account } from "../schema/auth.ts";
import { announcement, notification } from "../schema/notification.ts";
import { settlement } from "../schema/settlement.ts";

/** D1の`notification`から本人の通知を読み、既読の変更と削除を保存する。 */
export class D1NotificationRepository implements NotificationRepository {
  readonly #db: DrizzleD1Database;

  constructor(db: DrizzleD1Database) {
    this.#db = db;
  }

  async list(
    recipientUserId: string,
    { filter, page }: { filter: NotificationFilter; page: number },
  ) {
    const { limit, offset } = pageWindow(page);
    const [rows, unread] = await this.#db.batch([
      this.#select(recipientUserId, matchesFilter(filter))
        // 同じ日時の行も索引の順に読めるように、行の追加順で並びを決める。
        .orderBy(desc(notification.createdAt), desc(sql`${notification}.rowid`))
        .limit(limit)
        .offset(offset),
      this.#countUnread(recipientUserId),
    ]);
    return { page: toPage(rows.map(toRecord), page), unreadCount: unread[0]!.unreadCount };
  }

  async find(recipientUserId: string, notificationId: string) {
    const [[row], [sent]] = await this.#db.batch([
      this.#select(recipientUserId, eq(notification.id, notificationId)),
      this.#db
        .select({ content: announcement.content })
        .from(notification)
        .innerJoin(announcement, eq(announcement.id, notification.announcementId))
        .where(isReceivedBy(recipientUserId, notificationId)),
    ]);
    return row && { ...toRecord(row), content: sent?.content ?? null };
  }

  async setRead(recipientUserId: string, notificationId: string, read: boolean) {
    const [[updated], unread] = await this.#db.batch([
      this.#db
        .update(notification)
        .set({ readAt: read ? sql`coalesce(${notification.readAt}, ${Date.now()})` : null })
        .where(isReceivedBy(recipientUserId, notificationId))
        .returning({ readAt: notification.readAt }),
      this.#countUnread(recipientUserId),
    ]);
    return updated && { ...updated, unreadCount: unread[0]!.unreadCount };
  }

  async markAllRead(recipientUserId: string) {
    await this.#db
      .update(notification)
      .set({ readAt: new Date() })
      .where(isUnreadOf(recipientUserId));
  }

  async delete(recipientUserId: string, notificationId: string) {
    const deleted = await this.#db
      .delete(notification)
      .where(isReceivedBy(recipientUserId, notificationId))
      .returning({ id: notification.id });
    return deleted.length > 0;
  }

  /**
   * 本人の通知を、対象の現在の値と合わせて選ぶ。
   * 通知ごとに問い合わせないように、種類ごとの対象をすべて結合する。
   */
  #select(recipientUserId: string, condition: SQL | undefined) {
    return this.#db
      .select({
        notificationId: notification.id,
        notificationType: notification.notificationType,
        jaTitle: contentOf("$.ja.title"),
        enTitle: contentOf("$.en.title"),
        target: notification.target,
        readAt: notification.readAt,
        createdAt: notification.createdAt,
        auction: { title: auction.title, currentPrice: auction.currentPrice },
        providerId: account.providerId,
      })
      .from(notification)
      .leftJoin(announcement, eq(announcement.id, notification.announcementId))
      .leftJoin(settlement, eq(settlement.id, targetId("settlementId")))
      .leftJoin(
        auction,
        eq(auction.id, sql`coalesce(${targetId("auctionId")}, ${settlement.auctionId})`),
      )
      .leftJoin(
        account,
        and(
          eq(account.id, targetId("pointsConnectionId")),
          eq(account.userId, notification.recipientUserId),
        ),
      )
      .where(and(eq(notification.recipientUserId, recipientUserId), condition));
  }

  #countUnread(recipientUserId: string) {
    return this.#db
      .select({ unreadCount: count() })
      .from(notification)
      .where(isUnreadOf(recipientUserId));
  }
}

// --------------------------------------------------

/** 言語ごとの列に分けたタイトルを、入力のある言語だけを持つ値にまとめる。 */
function toRecord<Row extends { jaTitle: string | null; enTitle: string | null }>({
  jaTitle,
  enTitle,
  ...record
}: Row) {
  const title = {
    ...(jaTitle !== null && { ja: jaTitle }),
    ...(enTitle !== null && { en: enTitle }),
  };
  return { ...record, title: Object.keys(title).length > 0 ? title : null };
}

function isReceivedBy(recipientUserId: string, notificationId: string) {
  return and(
    eq(notification.id, notificationId),
    eq(notification.recipientUserId, recipientUserId),
  );
}

function isUnreadOf(recipientUserId: string) {
  return and(eq(notification.recipientUserId, recipientUserId), isNull(notification.readAt));
}

function targetId(key: keyof NotificationTarget): SQL {
  return sql`${notification.target} ->> ${sql.raw(`'${key}'`)}`;
}

/** お知らせの`content`から、1つの言語のタイトルか本文だけを取り出す式を作る。 */
function contentOf(path: string): SQL<string | null> {
  return sql`${announcement.content} ->> ${sql.raw(`'${path}'`)}`;
}

function matchesFilter({ readFilter, notificationTypes, q }: NotificationFilter) {
  return and(
    { ALL: undefined, UNREAD: isNull(notification.readAt), READ: isNotNull(notification.readAt) }[
      readFilter
    ],
    notificationTypes && inArray(notification.notificationType, [...notificationTypes]),
    q === undefined
      ? undefined
      : or(
          ...["$.ja.title", "$.ja.body", "$.en.title", "$.en.body"].map(
            (path) => sql`instr(lower(${contentOf(path)}), lower(${q})) > 0`,
          ),
        ),
  );
}
