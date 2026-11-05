import { and, eq, exists, or, type SQL, sql, type SQLWrapper } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";

import { APP_ADMIN_ROLE } from "../../../domain/users/app-admin";
import { member, user } from "../schema/auth";

/**
 * 閲覧者が、指定したOrganizationの対象（評価軸・パッケージ）を管理できるかを1か0で表す式を作る。
 * 対象の管理者（Organizationの`member`）か`appAdmin`なら管理できる。
 * 未ログインの閲覧者は`viewerId`を`null`とし、どの対象も管理できない。
 * 通知の受信者ごとに判定できるよう、閲覧者とOrganizationはSQLの式でも受け取る。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
export function manageableBy(
  db: DrizzleD1Database,
  viewerId: string | SQLWrapper | null,
  organizationId: AnySQLiteColumn | SQLWrapper,
): SQL<number> {
  if (viewerId === null) return sql<number>`0`;
  return sql<number>`(${or(
    exists(
      db
        .select({ id: member.id })
        .from(member)
        .where(and(eq(member.organizationId, organizationId), eq(member.userId, viewerId))),
    ),
    exists(
      db
        .select({ id: user.id })
        .from(user)
        .where(and(eq(user.id, viewerId), eq(user.role, APP_ADMIN_ROLE))),
    ),
  )})`;
}
