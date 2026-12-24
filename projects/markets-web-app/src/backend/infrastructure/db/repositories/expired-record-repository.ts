import { asc, inArray, lt, lte, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import type { ExpiredRecordRepository } from "../../../usecases/ports/expired-record-repository.ts";
import { IDEMPOTENCY_RETENTION_MS } from "../../../usecases/ports/idempotency-result-repository.ts";
import { session, verification } from "../schema/auth.ts";
import { idempotencyResult } from "../schema/idempotency-result.ts";

/** D1の期限切れの行を、期限の索引の古い順に消す。 */
export class D1ExpiredRecordRepository implements ExpiredRecordRepository {
  readonly #db: DrizzleD1Database;

  constructor(db: DrizzleD1Database) {
    this.#db = db;
  }

  async deleteIdempotencyResults(now: Date, limit: number) {
    // 主キーが3列のため、行の番号で消す行を選ぶ。
    const rowId = sql`rowid`;
    const expired = this.#db
      .select({ rowId })
      .from(idempotencyResult)
      .where(lte(idempotencyResult.createdAt, new Date(now.getTime() - IDEMPOTENCY_RETENTION_MS)))
      .orderBy(asc(idempotencyResult.createdAt))
      .limit(limit);
    const { meta } = await this.#db.delete(idempotencyResult).where(inArray(rowId, expired));
    return meta.changes;
  }

  async deleteVerifications(now: Date, limit: number) {
    return this.#deleteExpired(verification, now, limit);
  }

  async deleteSessions(now: Date, limit: number) {
    return this.#deleteExpired(session, now, limit);
  }

  /** Better Authが無効と判断する、期限が`now`より前の行を消す。 */
  async #deleteExpired(table: typeof session | typeof verification, now: Date, limit: number) {
    const expired = this.#db
      .select({ id: table.id })
      .from(table)
      .where(lt(table.expiresAt, now))
      .orderBy(asc(table.expiresAt))
      .limit(limit);
    const { meta } = await this.#db.delete(table).where(inArray(table.id, expired));
    return meta.changes;
  }
}
