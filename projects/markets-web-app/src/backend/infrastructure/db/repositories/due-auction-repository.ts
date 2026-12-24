import { and, eq, lte, notExists } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import type { DueAuctionRepository } from "../../../usecases/ports/due-auction-repository.ts";
import { auction } from "../schema/auction.ts";
import { settlement } from "../schema/settlement.ts";

/** D1から、期限の来た処理が残っているオークションを索引で探す。 */
export class D1DueAuctionRepository implements DueAuctionRepository {
  readonly #db: DrizzleD1Database;

  constructor(db: DrizzleD1Database) {
    this.#db = db;
  }

  async findDueIds(now: Date, limit: number) {
    const [opening, closing, settling] = await this.#db.batch([
      this.#db
        .select({ auctionId: auction.id, dueAt: auction.startsAt })
        .from(auction)
        .where(and(eq(auction.status, "SCHEDULED"), lte(auction.startsAt, now)))
        .orderBy(auction.startsAt)
        .limit(limit),
      this.#db
        .select({ auctionId: auction.id, dueAt: auction.endsAt })
        .from(auction)
        .where(
          and(
            eq(auction.status, "OPEN"),
            lte(auction.endsAt, now),
            notExists(
              this.#db
                .select({ id: settlement.id })
                .from(settlement)
                .where(
                  and(eq(settlement.auctionId, auction.id), eq(settlement.status, "DEBITING")),
                ),
            ),
          ),
        )
        .orderBy(auction.endsAt)
        .limit(limit),
      this.#db
        .select({ auctionId: settlement.auctionId, dueAt: settlement.nextAttemptAt })
        .from(settlement)
        .where(and(eq(settlement.status, "DEBITING"), lte(settlement.nextAttemptAt, now)))
        .orderBy(settlement.nextAttemptAt)
        .limit(limit),
    ]);
    const due = [...opening, ...closing, ...settling].toSorted(
      (a, b) => Number(a.dueAt) - Number(b.dueAt),
    );
    return [...new Set(due.map(({ auctionId }) => auctionId))].slice(0, limit);
  }
}
