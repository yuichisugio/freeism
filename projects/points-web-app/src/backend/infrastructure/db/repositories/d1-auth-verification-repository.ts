import { asc, inArray, lte } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import type { AuthVerificationRepository } from "../../../usecases/ports/auth-verification-repository";
import { verification } from "../schema/auth";

/**
 * Better Authの`verification`を保存先とする、認証の一時的な検証情報の保存先。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export class D1AuthVerificationRepository implements AuthVerificationRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async deleteExpired(now: number, limit: number): Promise<void> {
    const expiredIds = this.db
      .select({ id: verification.id })
      .from(verification)
      .where(lte(verification.expiresAt, new Date(now)))
      .orderBy(asc(verification.expiresAt))
      .limit(limit);
    await this.db.delete(verification).where(inArray(verification.id, expiredIds));
  }
}
