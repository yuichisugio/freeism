import { and, eq, exists, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import { calculateRemainingQuantity } from "../../../domain/buy-now.ts";
import type {
  AuctionChange,
  AuctionRoomRepository,
  BidStandings,
  Payer,
  Purchase,
  RoomAuction,
} from "../../../usecases/ports/auction-room-repository.ts";
import { auction } from "../schema/auction.ts";
import { account, user } from "../schema/auth.ts";
import { autoBid, bid } from "../schema/bid.ts";
import { settlement } from "../schema/settlement.ts";
import { currentBidRowIds, firstReachedSequence } from "./current-bids.ts";
import { saveIdempotencyResult } from "./idempotency-result-repository.ts";
import { insertNotifications, insertOrRefreshNotifications } from "./notification-statements.ts";

/** AuctionRoomの待ち行列の中で、オークションをD1へ読み書きする。 */
export class D1AuctionRoomRepository implements AuctionRoomRepository {
  readonly #db: DrizzleD1Database;

  constructor(db: DrizzleD1Database) {
    this.#db = db;
  }

  async get(auctionId: string): Promise<RoomAuction> {
    const [auctions, settlements] = await this.#db.batch([
      this.#db.select().from(auction).where(eq(auction.id, auctionId)),
      this.#db
        .select({ row: settlement, buyerUserId: account.userId })
        .from(settlement)
        .leftJoin(account, eq(account.id, settlement.pointsConnectionId))
        .where(eq(settlement.auctionId, auctionId)),
    ]);
    const current = auctions[0]!;
    const buyNowSettlements = settlements.flatMap(({ row, buyerUserId }) =>
      buyerUserId === null ? [] : [{ ...toPurchase(row, buyerUserId), status: row.status }],
    );
    const pending = settlements.find(({ row }) => row.status === "DEBITING");
    return {
      ...current,
      buyNowSettlements,
      remainingQuantity: calculateRemainingQuantity(current.quantity, buyNowSettlements),
      buyNowPending: buyNowSettlements.some(({ status }) => status === "DEBITING"),
      pendingSettlement: pending
        ? {
            ...pending.row,
            purchase:
              pending.buyerUserId === null ? null : toPurchase(pending.row, pending.buyerUserId),
          }
        : null,
    };
  }

  async getStandings(auctionId: string): Promise<BidStandings> {
    const [currentBids, autoBids] = await this.#db.batch([
      this.#db
        .select({
          userId: user.id,
          name: user.name,
          pointsConnectionId: bid.pointsConnectionId,
          priceTickCount: bid.priceTickCount,
          quantity: bid.quantity,
          latestSequence: bid.reachedSequence,
          firstSequence: firstReachedSequence().as("first_sequence"),
        })
        .from(bid)
        .innerJoin(account, eq(account.id, bid.pointsConnectionId))
        .innerJoin(user, eq(user.id, account.userId))
        .where(inArray(sql`${bid}.rowid`, currentBidRowIds(auctionId))),
      this.#db.select().from(autoBid).where(eq(autoBid.auctionId, auctionId)),
    ]);
    return {
      bidders: currentBids,
      bids: currentBids
        .flatMap(({ userId, priceTickCount, quantity, firstSequence, latestSequence }) =>
          [...new Set([firstSequence, latestSequence])].map((reachedSequence) => ({
            userId,
            priceTickCount,
            quantity,
            reachedSequence,
          })),
        )
        .toSorted((a, b) => a.reachedSequence - b.reachedSequence),
      autoBids,
    };
  }

  async listBids(auctionId: string) {
    return this.#db
      .select({
        userId: account.userId,
        pointsConnectionId: bid.pointsConnectionId,
        priceTickCount: bid.priceTickCount,
        quantity: bid.quantity,
        reachedSequence: bid.reachedSequence,
      })
      .from(bid)
      .innerJoin(account, eq(account.id, bid.pointsConnectionId))
      .where(eq(bid.auctionId, auctionId))
      .orderBy(bid.reachedSequence);
  }

  async findPayerName(payer: Payer) {
    const row = await this.#db
      .select({ name: user.name })
      .from(account)
      .innerJoin(user, eq(user.id, account.userId))
      .where(isActiveConnection(payer))
      .get();
    return row?.name;
  }

  async commit(current: Pick<RoomAuction, "id" | "version" | "status">, change: AuctionChange) {
    try {
      await this.#db.batch([
        this.#advanceVersion(current, change),
        ...this.#saveChanges(current.id, change),
      ]);
      return true;
    } catch (error) {
      if (isStaleStateError(error)) return false;
      if (await this.#isCommitted(current, change)) return true;
      throw error;
    }
  }

  /**
   * オークションの行を更新する文を作る。
   * `batch()`は更新が0行でも取り消されないため、確定の条件を満たさなければ、`version`を`NULL`にして全体を失敗させる。
   */
  #advanceVersion(
    { id, version }: Pick<RoomAuction, "id" | "version">,
    { nextVersion, decidedAt, currentPrice, extension, payer }: AuctionChange,
  ) {
    const isUnchanged = and(
      eq(auction.version, version),
      payer &&
        exists(this.#db.select({ id: account.id }).from(account).where(isActiveConnection(payer))),
    );
    return this.#db
      .update(auction)
      .set({
        version: sql`CASE WHEN ${isUnchanged} THEN ${nextVersion} END`,
        currentPrice,
        ...extension,
        ...(nextVersion !== version && { updatedAt: decidedAt }),
      })
      .where(eq(auction.id, id));
  }

  #saveChanges(
    auctionId: string,
    {
      decidedAt,
      status,
      newBids,
      autoBid: setting,
      notifications,
      newSettlement,
      settlement: progress,
      idempotencyRecord,
    }: AuctionChange,
  ): BatchItem<"sqlite">[] {
    return [
      ...(newBids?.length ? [this.#insertBids(auctionId, newBids, decidedAt)] : []),
      ...(setting ? [this.#saveAutoBid(auctionId, setting, decidedAt)] : []),
      ...(notifications ?? [])
        .filter(({ recipientUserIds }) => recipientUserIds.length > 0)
        .flatMap(({ settlementId, ...notification }) => {
          const target = settlementId ? { settlementId } : { auctionId };
          const row = { ...notification, target, receivedAt: decidedAt };
          return row.notificationType === "BID_OUTBID"
            ? insertOrRefreshNotifications(this.#db, row)
            : [insertNotifications(this.#db, row)];
        }),
      // `OPEN`でないオークションへの入札は、トリガーが拒否するため、状態は入札より後に変える。
      ...(status
        ? [this.#db.update(auction).set({ status }).where(eq(auction.id, auctionId))]
        : []),
      ...(newSettlement ? [this.#insertSettlement(auctionId, newSettlement, decidedAt)] : []),
      ...(progress ? [this.#updateSettlement(progress, decidedAt)] : []),
      ...(idempotencyRecord ? saveIdempotencyResult(this.#db, idempotencyRecord) : []),
    ];
  }

  /** 入札の件数で変数と文の数が変わらないように、入札をJSONで渡す。 */
  #insertBids(auctionId: string, newBids: NonNullable<AuctionChange["newBids"]>, bidAt: Date) {
    const rows = JSON.stringify(
      newBids.map((newBid) => [
        newBid.pointsConnectionId,
        newBid.bidType,
        newBid.quantity,
        bid.priceTickCount.mapToDriverValue(newBid.priceTickCount),
        newBid.reachedSequence,
      ]),
    );
    return this.#db
      .insert(bid)
      .select(
        sql`SELECT ${auctionId}, value ->> 0, value ->> 1, value ->> 2, value ->> 3, value ->> 4, ${bidAt.getTime()} FROM json_each(${rows})`,
      );
  }

  #saveAutoBid(
    auctionId: string,
    { userId, autoBidMaxTickCount }: NonNullable<AuctionChange["autoBid"]>,
    updatedAt: Date,
  ) {
    if (!autoBidMaxTickCount) {
      return this.#db
        .delete(autoBid)
        .where(and(eq(autoBid.auctionId, auctionId), eq(autoBid.userId, userId)));
    }
    return this.#db
      .insert(autoBid)
      .values({ auctionId, userId, autoBidMaxTickCount, createdAt: updatedAt, updatedAt })
      .onConflictDoUpdate({
        target: [autoBid.auctionId, autoBid.userId],
        set: { autoBidMaxTickCount, updatedAt },
      });
  }

  #insertSettlement(
    auctionId: string,
    { purchase, ...row }: NonNullable<AuctionChange["newSettlement"]>,
    createdAt: Date,
  ) {
    return this.#db.insert(settlement).values({
      ...row,
      auctionId,
      pointsConnectionId: purchase?.pointsConnectionId,
      quantity: purchase?.quantity,
      createdAt,
      updatedAt: createdAt,
    });
  }

  /**
   * 精算の行を更新する文を作る。
   * 読んだときから要求か次の試行時刻が変わっていれば、`status`を`NULL`にして全体を失敗させる。
   */
  #updateSettlement({ current, next }: NonNullable<AuctionChange["settlement"]>, updatedAt: Date) {
    const { status, ...progress } = next;
    const isUnchanged = and(
      eq(settlement.status, "DEBITING"),
      eq(settlement.idempotencyKey, current.idempotencyKey),
      isSameDate(settlement.sentAt, current.sentAt),
      isSameDate(settlement.nextAttemptAt, current.nextAttemptAt),
    );
    return this.#db
      .update(settlement)
      .set({ ...progress, status: sql`CASE WHEN ${isUnchanged} THEN ${status} END`, updatedAt })
      .where(eq(settlement.id, current.id));
  }

  /**
   * 失敗した確定が、応答だけを失い、D1には保存されているかを確かめる。
   * `version`を進めない変更は区別できないため、保存されていないものとして扱う。
   */
  async #isCommitted(
    { id, version, status }: Pick<RoomAuction, "id" | "version" | "status">,
    { nextVersion, decidedAt, status: nextStatus = status }: AuctionChange,
  ): Promise<boolean> {
    if (nextVersion === version) return false;
    const saved = await this.#db
      .select({ id: auction.id })
      .from(auction)
      .where(
        and(
          eq(auction.id, id),
          eq(auction.version, nextVersion),
          eq(auction.status, nextStatus),
          eq(auction.updatedAt, decidedAt),
        ),
      )
      .get();
    return saved !== undefined;
  }
}

// --------------------------------------------------

/** 連携が本人のもので、オークションの接続先と同じで、有効であることを表す条件。 */
function isActiveConnection({ userId, pointsConnectionId, providerId }: Payer) {
  return and(
    eq(account.id, pointsConnectionId),
    eq(account.userId, userId),
    eq(account.providerId, providerId),
    isNotNull(account.refreshToken),
  );
}

/** 日時の列が、`NULL`も含めて同じ値であることを表す条件。 */
function isSameDate(
  column: typeof settlement.sentAt | typeof settlement.nextAttemptAt,
  at: Date | null,
) {
  return at ? eq(column, at) : isNull(column);
}

/** 即時購入の精算の行から、購入の内容を取り出す。 */
function toPurchase(
  { pointsConnectionId, quantity }: typeof settlement.$inferSelect,
  buyerUserId: string,
): Purchase {
  return { buyerUserId, pointsConnectionId: pointsConnectionId!, quantity: quantity! };
}

/** 確定の条件を満たさず、必須の列が`NULL`になって取り消されたことによる失敗かを判定する。 */
function isStaleStateError(error: unknown): boolean {
  return /NOT NULL constraint failed: (?:auction\.version|settlement\.status)/.test(String(error));
}
