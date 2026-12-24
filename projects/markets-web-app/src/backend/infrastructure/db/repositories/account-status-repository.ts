import { and, eq, exists, inArray, like, ne, notExists, or } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { union } from "drizzle-orm/sqlite-core";

import {
  ACCOUNTS_PROVIDER_ID,
  PROVISIONAL_USER_NAME,
  USER_ROLE,
} from "../../../../shared/contracts/auth.ts";
import type {
  AccountClosure,
  AccountStatusRepository,
} from "../../../usecases/ports/account-status-repository.ts";
import { POINTS_PROVIDER_ID_PATTERN } from "../../auth/oauth-client-config.ts";
import { auction } from "../schema/auction.ts";
import { account, session, user } from "../schema/auth.ts";
import { autoBid, bid } from "../schema/bid.ts";
import { notification } from "../schema/notification.ts";
import { settlement } from "../schema/settlement.ts";
import { watchlist } from "../schema/watchlist.ts";

/** D1へ、利用者の退会と再開を保存する。 */
export class D1AccountStatusRepository implements AccountStatusRepository {
  readonly #db: DrizzleD1Database;

  constructor(db: DrizzleD1Database) {
    this.#db = db;
  }

  /**
   * `batch()`は更新が0行でも取り消されないため、最初の文だけで退会を判定し、後の文は退会済みのときだけ変える。
   * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#user
   */
  async close(userId: string): Promise<AccountClosure> {
    const db = this.#db;
    const blockingAuctions = selectBlockingAuctions(db, userId);
    const isClosed = exists(
      db
        .select({ id: user.id })
        .from(user)
        .where(and(eq(user.id, userId), eq(user.profileStatus, "CLOSED"))),
    );
    const [closed, blocking] = await db.batch([
      db
        .update(user)
        .set({
          profileStatus: "CLOSED",
          name: PROVISIONAL_USER_NAME,
          image: null,
          externalAccounts: "[]",
          role: USER_ROLE,
        })
        .where(
          and(eq(user.id, userId), eq(user.profileStatus, "ACTIVE"), notExists(blockingAuctions)),
        )
        .returning({ id: user.id }),
      blockingAuctions,
      db.delete(session).where(and(eq(session.userId, userId), isClosed)),
      db
        .update(account)
        .set({ accessToken: null, refreshToken: null })
        .where(
          and(
            eq(account.userId, userId),
            like(account.providerId, POINTS_PROVIDER_ID_PATTERN),
            isClosed,
          ),
        ),
      db
        .delete(account)
        .where(
          and(eq(account.userId, userId), eq(account.providerId, ACCOUNTS_PROVIDER_ID), isClosed),
        ),
      db.delete(watchlist).where(and(eq(watchlist.userId, userId), isClosed)),
      db.delete(notification).where(and(eq(notification.recipientUserId, userId), isClosed)),
      // 利用者だけで引く索引がないため、本人が入札したオークションで絞り、主キーで引く。
      db
        .delete(autoBid)
        .where(
          and(
            inArray(autoBid.auctionId, selectBiddenAuctions(db, userId)),
            eq(autoBid.userId, userId),
            isClosed,
          ),
        ),
    ]);
    if (closed.length > 0) return { outcome: "CLOSED" };
    if (blocking.length === 0) return { outcome: "ALREADY_CLOSED" };
    return {
      outcome: "BLOCKED",
      blockingAuctionIds: blocking.map(({ auctionId }) => auctionId),
    };
  }

  async reopen(userId: string) {
    await this.#db
      .update(user)
      .set({ profileStatus: "ACTIVE" })
      .where(and(eq(user.id, userId), eq(user.profileStatus, "CLOSED")));
  }
}

// --------------------------------------------------

/** 本人が入札したオークションを選ぶ。 */
function selectBiddenAuctions(db: DrizzleD1Database, userId: string) {
  return db
    .select({ auctionId: bid.auctionId })
    .from(account)
    .innerJoin(bid, eq(bid.pointsConnectionId, account.id))
    .where(eq(account.userId, userId));
}

/**
 * 本人の取引が進行中のオークションを選ぶ。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#退会と再開
 */
function selectBlockingAuctions(db: DrizzleD1Database, userId: string) {
  const ongoingSale = db
    .select({ auctionId: auction.id })
    .from(auction)
    .where(and(eq(auction.sellerUserId, userId), inArray(auction.status, ["SCHEDULED", "OPEN"])));
  const bidOnOpenAuction = db
    .select({ auctionId: auction.id })
    .from(auction)
    .where(and(inArray(auction.id, selectBiddenAuctions(db, userId)), eq(auction.status, "OPEN")));
  const boughtAuctions = db
    .select({ auctionId: settlement.auctionId })
    .from(account)
    .innerJoin(settlement, eq(settlement.pointsConnectionId, account.id))
    .where(and(eq(account.userId, userId), ne(settlement.status, "FAILED_RESTORED")));
  const pendingSettlement = db
    .select({ auctionId: settlement.auctionId })
    .from(settlement)
    .innerJoin(auction, eq(auction.id, settlement.auctionId))
    .where(
      and(
        eq(settlement.status, "DEBITING"),
        or(
          eq(auction.sellerUserId, userId),
          inArray(auction.id, selectBiddenAuctions(db, userId)),
          inArray(auction.id, boughtAuctions),
        ),
      ),
    );
  return union(ongoingSale, bidOnOpenAuction, pendingSettlement);
}
