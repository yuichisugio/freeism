import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import { type AppAdmin, APP_ADMIN_ROLE, USER_ROLE } from "../../../domain/users/app-admin";
import {
  INITIAL_PROFILE,
  type PersonProfile,
  type PointsUser,
  type ProfileSettings,
} from "../../../domain/users/points-user";
import type { AdminMembership } from "../../../usecases/account-closure/preview-account-closure";
import type { UserRepository } from "../../../usecases/ports/user-repository";
import { member, session, user } from "../schema/auth";
import { evaluationCriterion } from "../schema/evaluation-criterion";
import { pointPackage } from "../schema/point-package";
import { clearAutoDistributionQuery } from "./d1-auto-distribution-setting-repository";

/**
 * Pointsの利用者として読む、`user`の列。
 */
const pointsUserColumns = {
  id: user.id,
  pointsStatus: user.pointsStatus,
  name: user.name,
  description: user.description,
  isProfilePublic: user.isProfilePublic,
  isBasicInfoPublic: user.isBasicInfoPublic,
  isPointListPublic: user.isPointListPublic,
  isPointPackagesPublic: user.isPointPackagesPublic,
  isConnectionsPublic: user.isConnectionsPublic,
  isHistoryPublic: user.isHistoryPublic,
};

/**
 * 更新者・管理者などの人物として読む、`user`の列。
 */
export const personProfileColumns = {
  userId: user.id,
  name: user.name,
  pointsStatus: user.pointsStatus,
  isProfilePublic: user.isProfilePublic,
  isBasicInfoPublic: user.isBasicInfoPublic,
};

/**
 * Better Authの標準の`user`・`session`を保存先とする、Pointsの利用者の保存先。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export class D1UserRepository implements UserRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async findPointsUser(userId: string): Promise<PointsUser | null> {
    const row = await this.db.select(pointsUserColumns).from(user).where(eq(user.id, userId)).get();
    return row ?? null;
  }

  async findPeople(userIds: readonly string[]): Promise<Map<string, PersonProfile>> {
    const rows = await this.db
      .select(personProfileColumns)
      .from(user)
      .where(inArray(user.id, [...userIds]));
    return new Map(rows.map((row) => [row.userId, row]));
  }

  async updateProfileSettings(
    userId: string,
    changes: Partial<ProfileSettings>,
  ): Promise<PointsUser> {
    const row = await this.db
      .update(user)
      .set(changes)
      .where(eq(user.id, userId))
      .returning(pointsUserColumns)
      .get();
    // 存在する利用者だけを指定するため、必ず更新後の行がある。
    return row!;
  }

  async listAppAdmins(): Promise<AppAdmin[]> {
    const rows = await this.db
      .select({ userId: user.id, pointsStatus: user.pointsStatus, banned: user.banned })
      .from(user)
      .where(eq(user.role, APP_ADMIN_ROLE));
    return rows.map((row) => ({ ...row, banned: row.banned === true }));
  }

  async listAdminMemberships(userId: string): Promise<AdminMembership[]> {
    const targetsOf = (
      targetType: "EVALUATION_CRITERION" | "POINT_PACKAGE",
      table: typeof evaluationCriterion | typeof pointPackage,
    ) =>
      this.db
        .select({
          targetType: sql<typeof targetType>`${targetType}`.as("target_type"),
          targetId: table.id,
          name: table.name,
        })
        .from(member)
        .innerJoin(table, eq(table.organizationId, member.organizationId))
        .where(eq(member.userId, userId))
        .orderBy(asc(table.name), asc(table.id));
    const [criteria, packages] = await this.db.batch([
      targetsOf("EVALUATION_CRITERION", evaluationCriterion),
      targetsOf("POINT_PACKAGE", pointPackage),
    ]);
    return [...criteria, ...packages];
  }

  async closeAccount(userId: string, now: number): Promise<void> {
    await this.db.batch([
      this.db
        .update(user)
        .set({ ...INITIAL_PROFILE, pointsStatus: "CLOSED", role: USER_ROLE })
        .where(eq(user.id, userId)),
      this.db.delete(member).where(eq(member.userId, userId)),
      clearAutoDistributionQuery(this.db, userId, now),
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
