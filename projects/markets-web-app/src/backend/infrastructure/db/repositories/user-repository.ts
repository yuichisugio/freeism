import { and, count, desc, eq, inArray, isNotNull, isNull, ne, sql, sum } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { unionAll } from "drizzle-orm/sqlite-core";

import { ACCOUNTS_PROVIDER_ID } from "../../../../shared/contracts/auth.ts";
import type { VerifiedAccount } from "../../../usecases/ports/accounts-gateway.ts";
import type {
  ExternalAccount,
  ProfileContent,
  UserRepository,
} from "../../../usecases/ports/user-repository.ts";
import { pageWindow, toPage } from "../pagination.ts";
import { auction } from "../schema/auction.ts";
import { account, user } from "../schema/auth.ts";
import { bid } from "../schema/bid.ts";
import { settlement, tradeReview } from "../schema/settlement.ts";

/**
 * D1から公開プロフィールと受けた評価を読み、本人の編集を保存する。
 * `externalAccounts`と`verifiedAccounts`の列は文字列のため、JSONとの変換をここで行う。
 */
export class D1UserRepository implements UserRepository {
  readonly #db: DrizzleD1Database;

  constructor(db: DrizzleD1Database) {
    this.#db = db;
  }

  async findProfile(userId: string) {
    const [[row], accountsConnections, [ratings], [blackCounts]] = await this.#db.batch([
      this.#db
        .select({ name: user.name, externalAccounts: user.externalAccounts })
        .from(user)
        .where(isActiveUser(userId)),
      this.#db
        .select({ verifiedAccounts: account.verifiedAccounts })
        .from(account)
        .where(
          and(
            eq(account.userId, userId),
            eq(account.providerId, ACCOUNTS_PROVIDER_ID),
            isNotNull(account.verifiedAccounts),
          ),
        )
        .orderBy(account.createdAt, account.id),
      this.#db
        .select({
          totalRating: sum(tradeReview.rating).mapWith(Number).as("total_rating"),
          reviewCount: count().as("review_count"),
        })
        .from(tradeReview)
        .where(this.#isReceivedBy(userId)),
      this.#selectBlackCount(userId),
    ]);
    if (!row) return undefined;
    return {
      userId,
      name: row.name,
      externalAccounts: JSON.parse(row.externalAccounts) as ExternalAccount[],
      verifiedAccounts: accountsConnections.flatMap(
        ({ verifiedAccounts }) => JSON.parse(verifiedAccounts!) as VerifiedAccount[],
      ),
      totalRating: ratings!.totalRating ?? 0,
      reviewCount: ratings!.reviewCount,
      blackCount: blackCounts!.blackCount,
    };
  }

  async listReceivedReviews(userId: string, page: number) {
    const { limit, offset } = pageWindow(page);
    const [users, rows] = await this.#db.batch([
      this.#db.select({ id: user.id }).from(user).where(isActiveUser(userId)),
      // `batch()`の結果は列名で受け取るため、同じ名前の列を2つ選ばない。
      this.#db
        .select({
          reviewer: { userId: user.id, name: user.name },
          auctionId: settlement.auctionId,
          auctionTitle: auction.title,
          rating: tradeReview.rating,
          comment: tradeReview.comment,
          updatedAt: tradeReview.updatedAt,
        })
        .from(tradeReview)
        .innerJoin(settlement, eq(settlement.id, tradeReview.settlementId))
        .innerJoin(auction, eq(auction.id, settlement.auctionId))
        .innerJoin(user, eq(user.id, tradeReview.reviewerUserId))
        .where(this.#isReceivedBy(userId))
        .orderBy(desc(tradeReview.updatedAt), desc(sql`${tradeReview}.rowid`))
        .limit(limit)
        .offset(offset),
    ]);
    return users.length > 0 ? toPage(rows, page) : undefined;
  }

  async updateProfile(userId: string, { name, externalAccounts }: Partial<ProfileContent>) {
    const updated = await this.#db
      .update(user)
      .set({
        name,
        externalAccounts: externalAccounts && JSON.stringify(externalAccounts),
        updatedAt: new Date(),
      })
      .where(isActiveUser(userId))
      .returning({ id: user.id });
    return updated.length > 0;
  }

  /** 落札者として受けた評価と、出品者として受けた評価を選ぶ条件。それぞれの索引で引く。 */
  #isReceivedBy(userId: string) {
    const rowId = sql`${tradeReview}.rowid`;
    const asWinner = this.#db
      .select({ rowId })
      .from(tradeReview)
      .where(and(eq(tradeReview.winnerUserId, userId), ne(tradeReview.reviewerUserId, userId)));
    const asSeller = this.#db
      .select({ rowId })
      .from(auction)
      .innerJoin(settlement, eq(settlement.auctionId, auction.id))
      .innerJoin(tradeReview, eq(tradeReview.settlementId, settlement.id))
      .where(
        and(
          eq(auction.sellerUserId, userId),
          eq(tradeReview.reviewerUserId, tradeReview.winnerUserId),
        ),
      );
    return inArray(rowId, unionAll(asWinner, asSeller));
  }

  /**
   * 本人が入札したオークションの、終了時の精算から数える。
   * 終了時の精算は1オークションに1件のため、オークションと利用者の組ごとに1件になる。
   * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#残高不足者の除外とブラックカウント
   */
  #selectBlackCount(userId: string) {
    const biddenAuction = this.#db
      .selectDistinct({ auctionId: bid.auctionId })
      .from(account)
      .innerJoin(bid, eq(bid.pointsConnectionId, account.id))
      .where(eq(account.userId, userId))
      .as("bidden_auction");
    // 全オークションの精算を走査しないように、`CROSS JOIN`で本人の入札から先に引かせる。
    return this.#db
      .select({ blackCount: count().as("black_count") })
      .from(biddenAuction)
      .crossJoin(settlement)
      .where(
        and(
          eq(settlement.auctionId, biddenAuction.auctionId),
          isNull(settlement.pointsConnectionId),
          sql`EXISTS (
            SELECT 1 FROM json_each(${settlement.rejectedUsers}) AS rejected
            WHERE rejected.value ->> 'userId' = ${userId}
              AND rejected.value ->> 'reason' = 'INSUFFICIENT_BALANCE'
          )`,
        ),
      );
  }
}

// --------------------------------------------------

/** 退会していない本人の行であることを表す条件。 */
function isActiveUser(userId: string) {
  return and(eq(user.id, userId), eq(user.profileStatus, "ACTIVE"));
}
