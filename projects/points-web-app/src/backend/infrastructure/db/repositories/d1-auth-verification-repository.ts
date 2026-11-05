import { asc, inArray, lte } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import type { AuthVerificationRepository } from "../../../usecases/ports/auth-verification-repository";
import { oauthClientAssertion, session, verification } from "../schema/auth";

/**
 * Better Authの`verification`・`oauth_client_assertion`・`session`を保存先とする、認証の期限付きの検証情報とセッションの保存先。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export class D1AuthVerificationRepository implements AuthVerificationRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async deleteExpired(now: number, limit: number): Promise<number> {
    const expiredIds = this.db
      .select({ id: verification.id })
      .from(verification)
      .where(lte(verification.expiresAt, new Date(now)))
      .orderBy(asc(verification.expiresAt))
      .limit(limit);
    const result = await this.db.delete(verification).where(inArray(verification.id, expiredIds));
    return result.meta.changes;
  }

  async deleteExpiredClientAssertions(now: number, limit: number): Promise<number> {
    const expiredIds = this.db
      .select({ id: oauthClientAssertion.id })
      .from(oauthClientAssertion)
      .where(lte(oauthClientAssertion.expiresAt, new Date(now)))
      .orderBy(asc(oauthClientAssertion.expiresAt))
      .limit(limit);
    const result = await this.db
      .delete(oauthClientAssertion)
      .where(inArray(oauthClientAssertion.id, expiredIds));
    return result.meta.changes;
  }

  /**
   * 消したセッションを持つOAuthのTokenの`session_id`は、標準の外部キーの`ON DELETE SET NULL`で空になる。
   */
  async deleteExpiredSessions(now: number, limit: number): Promise<number> {
    const expiredIds = this.db
      .select({ id: session.id })
      .from(session)
      .where(lte(session.expiresAt, new Date(now)))
      .orderBy(asc(session.expiresAt))
      .limit(limit);
    const result = await this.db.delete(session).where(inArray(session.id, expiredIds));
    return result.meta.changes;
  }
}
