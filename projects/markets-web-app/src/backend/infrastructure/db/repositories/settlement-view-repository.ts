import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { alias, unionAll } from "drizzle-orm/sqlite-core";

import type {
  SettlementRecord,
  SettlementUser,
  SettlementViewRepository,
} from "../../../usecases/ports/settlement-view-repository.ts";
import { pageWindow, toPage } from "../pagination.ts";
import { auction } from "../schema/auction.ts";
import { account, user } from "../schema/auth.ts";
import { bid } from "../schema/bid.ts";
import { settlement, tradeReview } from "../schema/settlement.ts";
import { currentBidRowIds } from "./current-bids.ts";

const buyer = alias(user, "buyer");
const settlementRowId = sql<number>`${settlement}.rowid`;

/** D1から、当事者に表示する精算を読む。 */
export class D1SettlementViewRepository implements SettlementViewRepository {
  readonly #db: DrizzleD1Database;

  constructor(db: DrizzleD1Database) {
    this.#db = db;
  }

  async find(settlementId: string) {
    const row = await this.#selectSettlements().where(eq(settlement.id, settlementId)).get();
    return row && toSettlementRecord(row);
  }

  async listByParticipant(userId: string, page: number) {
    const { limit, offset } = pageWindow(page);
    const asSeller = this.#db
      .select({ rowId: settlementRowId })
      .from(auction)
      .innerJoin(settlement, eq(settlement.auctionId, auction.id))
      .where(eq(auction.sellerUserId, userId));
    const rows = await this.#selectSettlements()
      .where(inArray(settlementRowId, unionAll(asSeller, ...this.#selectPaidBy(userId))))
      .orderBy(desc(settlement.createdAt), desc(settlementRowId))
      .limit(limit)
      .offset(offset);
    return toPage(rows.map(toSettlementRecord), page);
  }

  async listSettledCandidates(auctionId: string, userId: string) {
    // 利用者のほかのオークションの入札を読まないように、終了時の精算は入札の有無を確かめずに返す。
    const rows = await this.#selectSettlements()
      .where(
        and(
          eq(settlement.auctionId, auctionId),
          eq(settlement.status, "SETTLED"),
          or(isNull(settlement.pointsConnectionId), eq(account.userId, userId)),
        ),
      )
      .orderBy(desc(settlement.debitedAt));
    return rows.map(toSettlementRecord);
  }

  async getClosing(auctionId: string) {
    // 入札の件数だけ`account`と`user`を読まないように、入札者は入札と分けて1人1回だけ引く。
    const [bids, bidders, buyNowSettlements] = await this.#db.batch([
      this.#db
        .select({
          pointsConnectionId: bid.pointsConnectionId,
          priceTickCount: bid.priceTickCount,
          quantity: bid.quantity,
          reachedSequence: bid.reachedSequence,
        })
        .from(bid)
        .where(eq(bid.auctionId, auctionId))
        .orderBy(asc(bid.reachedSequence)),
      this.#db
        .select({ pointsConnectionId: account.id, userId: account.userId, name: user.name })
        .from(bid)
        .innerJoin(account, eq(account.id, bid.pointsConnectionId))
        .innerJoin(user, eq(user.id, account.userId))
        .where(inArray(sql`${bid}.rowid`, currentBidRowIds(auctionId))),
      this.#db
        .select({ quantity: sql<number>`${settlement.quantity}`, status: settlement.status })
        .from(settlement)
        .where(and(eq(settlement.auctionId, auctionId), isNotNull(settlement.pointsConnectionId))),
    ]);
    const userIds = new Map(
      bidders.map(({ pointsConnectionId, userId }) => [pointsConnectionId, userId]),
    );
    return {
      bids: bids.map((row) => ({ ...row, userId: userIds.get(row.pointsConnectionId)! })),
      bidders: bidders.map(({ userId, name }) => ({ userId, name })),
      buyNowSettlements,
    };
  }

  listReviews(settlementId: string) {
    return this.#db
      .select({
        winnerUserId: tradeReview.winnerUserId,
        reviewerUserId: tradeReview.reviewerUserId,
        rating: tradeReview.rating,
        comment: tradeReview.comment,
      })
      .from(tradeReview)
      .where(eq(tradeReview.settlementId, settlementId));
  }

  /** 出品者と購入者の表示名を加えた、精算の問い合わせを作る。 */
  #selectSettlements() {
    return this.#db
      .select({
        settlementId: settlement.id,
        auctionId: auction.id,
        auctionTitle: auction.title,
        status: settlement.status,
        debitedAt: settlement.debitedAt,
        rejectedUsers: settlement.rejectedUsers,
        seller: { userId: user.id, name: user.name },
        auctionQuantity: auction.quantity,
        buyNowPriceTickCount: auction.buyNowPriceTickCount,
        pointPackageComponents: auction.pointPackageComponents,
        buyer: { userId: buyer.id, name: buyer.name },
        pointsConnectionId: settlement.pointsConnectionId,
        quantity: settlement.quantity,
      })
      .from(settlement)
      .innerJoin(auction, eq(auction.id, settlement.auctionId))
      .innerJoin(user, eq(user.id, auction.sellerUserId))
      .leftJoin(account, eq(account.id, settlement.pointsConnectionId))
      .leftJoin(buyer, eq(buyer.id, account.userId));
  }

  /** 利用者が即時購入した精算と、入札したオークションの終了時の精算を選ぶ。 */
  #selectPaidBy(userId: string) {
    const asBuyer = this.#db
      .select({ rowId: settlementRowId })
      .from(account)
      .innerJoin(settlement, eq(settlement.pointsConnectionId, account.id))
      .where(eq(account.userId, userId));
    const asBidder = this.#db
      .select({ rowId: settlementRowId })
      .from(account)
      .innerJoin(bid, eq(bid.pointsConnectionId, account.id))
      .innerJoin(settlement, eq(settlement.auctionId, bid.auctionId))
      .where(and(eq(account.userId, userId), isNull(settlement.pointsConnectionId)));
    return [asBuyer, asBidder] as const;
  }
}

// --------------------------------------------------

type SettlementRow = Omit<SettlementRecord, "purchase"> & {
  buyer: SettlementUser | null;
  pointsConnectionId: string | null;
  quantity: number | null;
};

function toSettlementRecord({
  buyer: rowBuyer,
  pointsConnectionId,
  quantity,
  ...record
}: SettlementRow): SettlementRecord {
  return {
    ...record,
    // 即時購入の行は、購入者・支払名義・数量のすべてを持つ。
    purchase: rowBuyer && {
      buyer: rowBuyer,
      pointsConnectionId: pointsConnectionId!,
      quantity: quantity!,
    },
  };
}
