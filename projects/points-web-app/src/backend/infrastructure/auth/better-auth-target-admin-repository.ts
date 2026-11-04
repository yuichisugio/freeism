import { isAPIError } from "better-auth/api";
import { and, asc, eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import { APP_ADMIN_ROLE } from "../../domain/users/app-admin";
import type {
  AdminCandidate,
  TargetAccess,
  TargetAdmin,
  TargetAdminRepository,
  TargetAdminRole,
} from "../../usecases/ports/target-admin-repository";
import { UsecaseError } from "../../usecases/usecase-error";
import { personProfileColumns } from "../db/repositories/d1-user-repository";
import { member, user } from "../db/schema/auth";
import type { getAuth } from "./auth";

/**
 * 標準の`addMember`の拒否のうち、Pointsのエラーコードへ写すもの。
 * 人数の上限は`membershipLimit`、操作できない追加先は`beforeAddMember`のフックが拒否する。
 */
const ADD_MEMBER_REJECTIONS = {
  ORGANIZATION_MEMBERSHIP_LIMIT_REACHED: "ADMIN_LIMIT_REACHED",
  ADMIN_TARGET_UNAVAILABLE: "ADMIN_TARGET_UNAVAILABLE",
} as const;

/**
 * Better AuthのOrganizationの`member`を保存先とする、対象の管理者所属の保存先。
 * 追加・解除は標準の`auth.api`を呼び、解除では操作者の要求のヘッダーでセッションを渡す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 * @see ../../http/routes/evaluation-criterion-admin-routes.worker.test.ts
 */
export class BetterAuthTargetAdminRepository implements TargetAdminRepository {
  constructor(
    private readonly db: DrizzleD1Database,
    private readonly auth: ReturnType<typeof getAuth>,
    private readonly headers: Headers,
  ) {}

  async findAccess(organizationId: string, userId: string): Promise<TargetAccess> {
    const row = await this.db
      .select({ role: user.role, memberId: member.id })
      .from(user)
      .leftJoin(member, and(eq(member.userId, user.id), eq(member.organizationId, organizationId)))
      .where(eq(user.id, userId))
      .get();
    return { isAdmin: row?.memberId != null, isAppAdmin: row?.role === APP_ADMIN_ROLE };
  }

  async listAdmins(organizationId: string): Promise<TargetAdmin[]> {
    const rows = await this.db
      .select({ memberId: member.id, addedAt: member.createdAt, ...personProfileColumns })
      .from(member)
      .innerJoin(user, eq(user.id, member.userId))
      .where(eq(member.organizationId, organizationId))
      .orderBy(asc(member.createdAt), asc(member.userId));
    return rows.map((row) => ({ ...row, addedAt: row.addedAt.getTime() }));
  }

  async findCandidate(userId: string): Promise<AdminCandidate | null> {
    const row = await this.db
      .select({ name: user.name, pointsStatus: user.pointsStatus, banned: user.banned })
      .from(user)
      .where(eq(user.id, userId))
      .get();
    return row === undefined ? null : { ...row, banned: row.banned === true };
  }

  async add(
    organizationId: string,
    userId: string,
    role: TargetAdminRole,
  ): Promise<{ addedAt: number }> {
    try {
      const added = await this.auth.api.addMember({ body: { userId, organizationId, role } });
      return { addedAt: new Date(added.createdAt).getTime() };
    } catch (error) {
      const code: unknown = isAPIError(error) ? error.body?.code : undefined;
      if (typeof code === "string" && code in ADD_MEMBER_REJECTIONS) {
        throw new UsecaseError(ADD_MEMBER_REJECTIONS[code as keyof typeof ADD_MEMBER_REJECTIONS]);
      }
      throw error;
    }
  }

  async removeAsMember(organizationId: string, memberId: string): Promise<void> {
    await this.auth.api.removeMember({
      headers: this.headers,
      body: { memberIdOrEmail: memberId, organizationId },
    });
  }

  async delete(memberId: string): Promise<void> {
    await this.db.delete(member).where(eq(member.id, memberId));
  }
}
