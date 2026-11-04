import { and, eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import { type AppAdmin, APP_ADMIN_ROLE, USER_ROLE } from "../../../domain/users/app-admin";
import { INITIAL_PROFILE } from "../../../domain/users/points-user";
import type { UserRepository } from "../../../usecases/ports/user-repository";
import { session, user } from "../schema/auth";

/**
 * Better Authの標準の`user`・`session`を保存先とする、Pointsの利用者の保存先。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export class D1UserRepository implements UserRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async listAppAdmins(): Promise<AppAdmin[]> {
    const rows = await this.db
      .select({ userId: user.id, pointsStatus: user.pointsStatus, banned: user.banned })
      .from(user)
      .where(eq(user.role, APP_ADMIN_ROLE));
    return rows.map((row) => ({ ...row, banned: row.banned === true }));
  }

  async closeAccount(userId: string): Promise<void> {
    await this.db.batch([
      this.db
        .update(user)
        .set({ ...INITIAL_PROFILE, pointsStatus: "CLOSED", role: USER_ROLE })
        .where(eq(user.id, userId)),
      this.db.delete(session).where(eq(session.userId, userId)),
    ]);
  }

  async reopenAccount(userId: string): Promise<boolean> {
    const result = await this.db
      .update(user)
      .set({ ...INITIAL_PROFILE, pointsStatus: "ACTIVE" })
      .where(and(eq(user.id, userId), eq(user.pointsStatus, "CLOSED")));
    return result.meta.changes > 0;
  }
}
