import BigNumber from "bignumber.js";
import { and, eq, getTableColumns, gt, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { nanoid } from "nanoid";

import type {
  AuctionContent,
  AuctionRepository,
  NewAuction,
  StoredAuction,
} from "../../../usecases/ports/auction-repository.ts";
import type { IdempotencyRecord } from "../../../usecases/ports/idempotency-result-repository.ts";
import { auction } from "../schema/auction.ts";
import { notification } from "../schema/notification.ts";
import { saveIdempotencyResult } from "./idempotency-result-repository.ts";

/**
 * 1つのSQL文に渡す、行をまとめたJSONの上限。
 * 評価軸の数の上限により、1行はD1の1つの値の上限の2MBを超えないため、1行だけで上限を超えた場合は、その行だけを渡す。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#csv出品
 */
const MAX_CHUNK_BYTES = 1_500_000;

const auctionColumns = Object.values(getTableColumns(auction));

/** D1へ、出品者と管理者によるオークションの変更を保存する。 */
export class D1AuctionRepository implements AuctionRepository {
  readonly #db: DrizzleD1Database;

  constructor(db: DrizzleD1Database) {
    this.#db = db;
  }

  async find(auctionId: string): Promise<StoredAuction | undefined> {
    return this.#db.select().from(auction).where(eq(auction.id, auctionId)).get();
  }

  async createAll(auctions: readonly NewAuction[], record: IdempotencyRecord) {
    const values = sql.join(
      auctionColumns.map((_, index) => sql.raw(`value ->> ${index}`)),
      sql`, `,
    );
    const inserts = splitIntoChunks(
      auctions.map((newAuction) => serializeRow(newAuction, record.createdAt)),
    ).map((chunk) =>
      this.#db.insert(auction).select(sql`SELECT ${values} FROM json_each(${chunk})`),
    );
    const [deleteExpired, insertResult] = saveIdempotencyResult(this.#db, record);
    await this.#db.batch([deleteExpired, ...inserts, insertResult]);
  }

  async update(
    { id, version }: Pick<StoredAuction, "id" | "version">,
    changes: Partial<AuctionContent>,
    now: Date,
  ) {
    const updated = await this.#db
      .update(auction)
      .set({ ...changes, version: version + 1, updatedAt: now })
      .where(and(isUnchangedSchedule({ id, version }), gt(auction.startsAt, now)))
      .returning({ id: auction.id });
    return updated.length > 0;
  }

  async cancelScheduled(
    { id, version }: Pick<StoredAuction, "id" | "version">,
    { notifiesSeller }: { notifiesSeller: boolean },
  ) {
    const now = new Date();
    const isUnchanged = isUnchangedSchedule({ id, version });
    const cancel = this.#db
      .update(auction)
      .set({ status: "CANCELLED", version: version + 1, updatedAt: now })
      .where(isUnchanged)
      .returning({ id: auction.id });
    if (!notifiesSeller) return (await cancel).length > 0;

    // 取り消すと条件に合わなくなるため、通知を先に作る。
    const [, cancelled] = await this.#db.batch([
      this.#db.insert(notification).select(
        this.#db
          .select({
            id: sql<string>`${nanoid()}`.as("id"),
            recipientUserId: auction.sellerUserId,
            notificationType: sql<"AUCTION_CANCELLED">`'AUCTION_CANCELLED'`.as("notification_type"),
            announcementId: sql<null>`NULL`.as("announcement_id"),
            target: sql`json_object('auctionId', ${auction.id})`.as("target"),
            readAt: sql<null>`NULL`.as("read_at"),
            createdAt: sql`${now.getTime()}`.as("created_at"),
          })
          .from(auction)
          .where(isUnchanged),
      ),
      cancel,
    ]);
    return cancelled.length > 0;
  }
}

// --------------------------------------------------

/** 読んだときから変わっていない、`SCHEDULED`のオークションであることを表す条件。 */
function isUnchangedSchedule({ id, version }: Pick<StoredAuction, "id" | "version">) {
  return and(eq(auction.id, id), eq(auction.version, version), eq(auction.status, "SCHEDULED"));
}

/** 新しいオークションの1行を、列の定義の順に値を並べたJSONの配列にする。 */
function serializeRow(newAuction: NewAuction, createdAt: Date): string {
  const row: Record<string, unknown> = {
    ...newAuction,
    currentPrice: new BigNumber(0),
    extensionCount: 0,
    status: "SCHEDULED",
    version: 1,
    createdAt,
    updatedAt: createdAt,
  } satisfies typeof auction.$inferSelect;
  return JSON.stringify(
    Object.entries(getTableColumns(auction)).map(([key, column]) =>
      row[key] === null ? null : column.mapToDriverValue(row[key]),
    ),
  );
}

/** 行のJSONを、UTF-8で上限以下のJSONの配列に分ける。 */
function splitIntoChunks(rows: readonly string[]): string[] {
  const chunks: string[][] = [];
  let chunkBytes = Number.POSITIVE_INFINITY;
  for (const row of rows) {
    // 区切りの`,`と、配列の括弧の分を含める。
    const rowBytes = Buffer.byteLength(row) + 1;
    if (chunkBytes + rowBytes > MAX_CHUNK_BYTES) {
      chunks.push([]);
      chunkBytes = 1;
    }
    chunks.at(-1)!.push(row);
    chunkBytes += rowBytes;
  }
  return chunks.map((chunk) => `[${chunk.join(",")}]`);
}
