import { eq, type SQL } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { nanoid } from "nanoid";

import type { ClaimRepository } from "../../../usecases/ports/claim-repository.ts";
import { auctionClaimToken } from "../schema/settlement.ts";

/** D1に、外部EC向けの落札証明を保存する。 */
export class D1ClaimRepository implements ClaimRepository {
  readonly #db: DrizzleD1Database;

  constructor(db: DrizzleD1Database) {
    this.#db = db;
  }

  async save(claim: { settlementId: string; winnerUserId: string; tokenHash: string }) {
    const now = new Date();
    const { claimId } = await this.#db
      .insert(auctionClaimToken)
      .values({ id: nanoid(), ...claim, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({
        target: [auctionClaimToken.settlementId, auctionClaimToken.winnerUserId],
        set: { tokenHash: claim.tokenHash, updatedAt: now },
      })
      .returning({ claimId: auctionClaimToken.id })
      .get();
    return claimId;
  }

  find(claimId: string) {
    return this.#findWhere(eq(auctionClaimToken.id, claimId));
  }

  findByTokenHash(tokenHash: string) {
    return this.#findWhere(eq(auctionClaimToken.tokenHash, tokenHash));
  }

  #findWhere(condition: SQL) {
    return this.#db
      .select({
        claimId: auctionClaimToken.id,
        settlementId: auctionClaimToken.settlementId,
        winnerUserId: auctionClaimToken.winnerUserId,
      })
      .from(auctionClaimToken)
      .where(condition)
      .get();
  }
}
