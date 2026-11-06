import { and, asc, eq, inArray, like, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import { ACCOUNTS_PROVIDER_ID_PREFIX } from "../../../domain/accounts-connections/accounts-connection";
import { type AppAdmin, APP_ADMIN_ROLE, USER_ROLE } from "../../../domain/users/app-admin";
import {
  INITIAL_PROFILE,
  type PersonProfile,
  type PointsUser,
} from "../../../domain/users/points-user";
import type {
  AdminMembership,
  ProfileSettingsUpdate,
  UserRepository,
} from "../../../usecases/ports/user-repository";
import {
  account,
  member,
  oauthAccessToken,
  oauthClient,
  oauthConsent,
  oauthRefreshToken,
  session,
  user,
} from "../schema/auth";
import { evaluationCriterion } from "../schema/evaluation-criterion";
import { notification } from "../schema/notification";
import { pointAmountVisibility } from "../schema/point-ledger";
import { pointPackage } from "../schema/point-package";
import { clearAutoDistributionQuery } from "./d1-auto-distribution-setting-repository";

/**
 * Pointsの利用者として読む、`user`の列。
 */
export const pointsUserColumns = {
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

  /**
   * 利用者の列の更新と、金額の公開設定の用意・更新を1つのbatchで確定する。
   * @see ../../../http/routes/user-profile-routes.worker.test.ts
   */
  async updateProfileSettings(
    userId: string,
    { settings, amountVisibilities, now }: ProfileSettingsUpdate,
  ): Promise<PointsUser> {
    const [rows] = await this.db.batch(
      profileSettingsQueries(this.db, userId, { settings, amountVisibilities, now }),
    );
    // 存在する利用者だけを指定するため、必ず保存後の行がある。
    return rows[0]!;
  }

  async isAppAdmin(userId: string): Promise<boolean> {
    const row = await this.db
      .select({ id: user.id })
      .from(user)
      .where(and(eq(user.id, userId), eq(user.role, APP_ADMIN_ROLE)))
      .get();
    return row !== undefined;
  }

  async listAppAdmins(): Promise<AppAdmin[]> {
    const rows = await this.db
      .select({ userId: user.id, pointsStatus: user.pointsStatus, banned: user.banned })
      .from(user)
      .where(eq(user.role, APP_ADMIN_ROLE));
    return rows.map((row) => ({ ...row, banned: row.banned === true }));
  }

  async listAdminMemberships(userId: string): Promise<AdminMembership[]> {
    const memberships = await this.db.batch(adminMembershipQueries(this.db, userId));
    return memberships.flat();
  }

  async closeAccount(userId: string, now: number): Promise<number> {
    const [releasedLinks] = await this.db.batch([
      this.db
        .delete(account)
        .where(
          and(
            eq(account.userId, userId),
            like(account.providerId, `${ACCOUNTS_PROVIDER_ID_PREFIX}%`),
          ),
        ),
      this.db
        .update(user)
        .set({ ...INITIAL_PROFILE, pointsStatus: "CLOSED", role: USER_ROLE })
        .where(eq(user.id, userId)),
      this.db.delete(member).where(eq(member.userId, userId)),
      clearAutoDistributionQuery(this.db, userId, now),
      this.db.delete(pointAmountVisibility).where(eq(pointAmountVisibility.userId, userId)),
      this.db.delete(notification).where(eq(notification.userId, userId)),
      this.db.delete(session).where(eq(session.userId, userId)),
      this.db.delete(oauthAccessToken).where(eq(oauthAccessToken.userId, userId)),
      this.db.delete(oauthRefreshToken).where(eq(oauthRefreshToken.userId, userId)),
      this.db.delete(oauthConsent).where(eq(oauthConsent.userId, userId)),
    ]);
    return releasedLinks.meta.changes;
  }

  async reopenAccount(userId: string): Promise<boolean> {
    const result = await this.db
      .update(user)
      .set({ ...INITIAL_PROFILE, pointsStatus: "ACTIVE" })
      .where(and(eq(user.id, userId), eq(user.pointsStatus, "CLOSED")));
    return result.meta.changes > 0;
  }
}

// --------------------------------------------------

/**
 * 本人が管理者として登録されている評価軸・パッケージ・OAuthクライアントを、種類ごとに名前・IDの順に読む3つの問い合わせを作る。
 * `appAdmin`のロールは含めない。
 * 退会の確認と、JSONエクスポートで使う。
 */
export function adminMembershipQueries(db: DrizzleD1Database, userId: string) {
  const targetsOf = <TTargetType extends "EVALUATION_CRITERION" | "POINT_PACKAGE">(
    targetType: TTargetType,
    table: typeof evaluationCriterion | typeof pointPackage,
  ) =>
    db
      .select({
        targetType: sql<TTargetType>`${targetType}`.as("target_type"),
        targetId: table.id,
        name: table.name,
      })
      .from(member)
      .innerJoin(table, eq(table.organizationId, member.organizationId))
      .where(eq(member.userId, userId))
      .orderBy(asc(table.name), asc(table.id));
  return [
    targetsOf("EVALUATION_CRITERION", evaluationCriterion),
    targetsOf("POINT_PACKAGE", pointPackage),
    db
      .select({
        targetType: sql<"OAUTH_CLIENT">`'OAUTH_CLIENT'`.as("target_type"),
        targetId: oauthClient.clientId,
        // Pointsのクライアントは、必ずアプリ名を付けて登録する。
        name: sql<string>`${oauthClient.name}`,
      })
      .from(member)
      .innerJoin(oauthClient, eq(oauthClient.referenceId, member.organizationId))
      .where(eq(member.userId, userId))
      .orderBy(asc(oauthClient.name), asc(oauthClient.clientId)),
  ] as const;
}

// --------------------------------------------------

/**
 * 利用者の列の更新と、金額の公開設定の用意・更新の文を作る。
 * 最初の文は、保存後の利用者の行を返す。
 * 利用者の列に変更がなければ、更新せずに今の行を読む文にする。
 * D1の1つの文の引数の上限（100個）を超えないよう、評価軸ごとの公開設定はJSONの配列1つで渡す。
 * プロフィールの設定と、設定復元の確定で使う。
 */
export function profileSettingsQueries(
  db: DrizzleD1Database,
  userId: string,
  { settings, amountVisibilities, now }: ProfileSettingsUpdate,
) {
  const where = eq(user.id, userId);
  // drizzle-ormは値のない`set()`を拒否するため、更新の文を作らない。
  const userQuery = Object.values(settings).every((value) => value === undefined)
    ? db.select(pointsUserColumns).from(user).where(where)
    : db.update(user).set(settings).where(where).returning(pointsUserColumns);
  return [userQuery, ...amountVisibilityQueries(db, userId, amountVisibilities, now)] as const;
}

/**
 * 評価軸ごとの金額の公開設定を保存する文を作る。
 * 行のない評価軸に両方とも非公開の行を用意してから、送った公開設定だけを上書きする。
 * JSONの真偽値は`->>`で1・0になり、送っていない項目は`NULL`になるため今の値を保つ。
 */
function amountVisibilityQueries(
  db: DrizzleD1Database,
  userId: string,
  amountVisibilities: ProfileSettingsUpdate["amountVisibilities"],
  now: number,
): BatchItem<"sqlite">[] {
  if (amountVisibilities.length === 0) return [];
  const items = JSON.stringify(amountVisibilities);
  return [
    db
      .insert(pointAmountVisibility)
      .select(
        sql`SELECT ${userId}, value ->> '$.evaluationCriterionId', 0, 0, ${now} FROM json_each(${items}) WHERE true`,
      )
      .onConflictDoNothing(),
    db
      .update(pointAmountVisibility)
      .set({
        isBalancePublic: sql`coalesce(item.value ->> '$.isBalancePublic', ${pointAmountVisibility.isBalancePublic})`,
        isEvaluationTotalPublic: sql`coalesce(item.value ->> '$.isEvaluationTotalPublic', ${pointAmountVisibility.isEvaluationTotalPublic})`,
        updatedAt: now,
      })
      .from(sql`json_each(${items}) AS item`)
      .where(
        and(
          eq(pointAmountVisibility.userId, userId),
          sql`${pointAmountVisibility.evaluationCriterionId} = item.value ->> '$.evaluationCriterionId'`,
        ),
      ),
  ];
}
