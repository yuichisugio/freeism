import { and, asc, eq, exists, isNull, like, notExists } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { union } from "drizzle-orm/sqlite-core";

import type {
  PointsConnection,
  PointsConnectionRepository,
} from "../../../usecases/ports/points-connection-repository.ts";
import { POINTS_PROVIDER_ID_PATTERN } from "../../auth/oauth-client-config.ts";
import { auction } from "../schema/auction.ts";
import { account } from "../schema/auth.ts";
import { bid } from "../schema/bid.ts";
import { settlement } from "../schema/settlement.ts";

/** D1の`account`から、Points連携の行を読み、解除する。 */
export class D1PointsConnectionRepository implements PointsConnectionRepository {
  readonly #db: DrizzleD1Database;

  constructor(db: DrizzleD1Database) {
    this.#db = db;
  }

  async listByUser(userId: string) {
    const rows = await this.#db
      .select()
      .from(account)
      .where(isPointsConnectionOf(userId))
      .orderBy(asc(account.createdAt), asc(account.id));
    return rows.map(toPointsConnection);
  }

  async findByUser(userId: string, pointsConnectionId: string) {
    const row = await this.#db
      .select()
      .from(account)
      .where(and(isPointsConnectionOf(userId), eq(account.id, pointsConnectionId)))
      .get();
    return row && toPointsConnection(row);
  }

  async unlink(pointsConnectionId: string) {
    const [, blockingAuctions] = await this.#db.batch([
      this.#db
        .update(account)
        .set({ accessToken: null, refreshToken: null })
        .where(
          and(
            eq(account.id, pointsConnectionId),
            notExists(selectBlockingAuctions(this.#db, pointsConnectionId)),
          ),
        ),
      selectBlockingAuctions(this.#db, pointsConnectionId),
    ]);
    return { blockingAuctionIds: blockingAuctions.map(({ auctionId }) => auctionId) };
  }
}

// --------------------------------------------------

function isPointsConnectionOf(userId: string) {
  return and(eq(account.userId, userId), like(account.providerId, POINTS_PROVIDER_ID_PATTERN));
}

function toPointsConnection({
  id,
  providerId,
  accountId,
  refreshToken,
}: typeof account.$inferSelect): PointsConnection {
  return { id, providerId, pointsUserId: accountId, isActive: refreshToken !== null };
}

/**
 * 連携を支払名義とし、支払いが残りうるオークションを選ぶ。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#解除と再認可
 */
function selectBlockingAuctions(db: DrizzleD1Database, pointsConnectionId: string) {
  const bidOnOpenAuction = db
    .select({ auctionId: bid.auctionId })
    .from(bid)
    .innerJoin(auction, eq(auction.id, bid.auctionId))
    .where(and(eq(bid.pointsConnectionId, pointsConnectionId), eq(auction.status, "OPEN")));
  const pendingBuyNow = db
    .select({ auctionId: settlement.auctionId })
    .from(settlement)
    .where(
      and(eq(settlement.pointsConnectionId, pointsConnectionId), eq(settlement.status, "DEBITING")),
    );
  // 終了時の精算は連携を持たないため、入札から支払名義を調べる。
  const pendingClosing = db
    .select({ auctionId: settlement.auctionId })
    .from(settlement)
    .where(
      and(
        isNull(settlement.pointsConnectionId),
        eq(settlement.status, "DEBITING"),
        exists(
          db
            .select({ auctionId: bid.auctionId })
            .from(bid)
            .where(
              and(
                eq(bid.auctionId, settlement.auctionId),
                eq(bid.pointsConnectionId, pointsConnectionId),
              ),
            ),
        ),
      ),
    );
  return union(bidOnOpenAuction, pendingBuyNow, pendingClosing);
}
