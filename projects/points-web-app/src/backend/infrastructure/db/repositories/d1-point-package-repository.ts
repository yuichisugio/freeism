import { and, asc, desc, eq, exists, notExists, or, sql, type SQL } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";

import type { IdempotencyResult } from "../../../domain/idempotency/idempotency-result";
import { createPrefixedId } from "../../../domain/ids/prefixed-id";
import {
  componentKeyOf,
  POINT_PACKAGE_ADMIN_ROLE,
  type PointPackage,
  type PointPackageComponent,
} from "../../../domain/point-packages/point-package";
import type {
  PointPackageVersionComponent,
  PointPackageVersionHeader,
} from "../../../domain/point-packages/point-package-expansion";
import { APP_ADMIN_ROLE } from "../../../domain/users/app-admin";
import type {
  ComponentTarget,
  NewPointPackage,
  PointPackageDeletion,
  PointPackageRepository,
  PointPackageUpdate,
} from "../../../usecases/ports/point-package-repository";
import { generateStandardId } from "../../auth/auth-options";
import { isForeignKeyViolation } from "../d1-errors";
import { member, organization, user } from "../schema/auth";
import { autoDistributionTargetVersion } from "../schema/auto-distribution-setting";
import { evaluationCriterion, evaluationCriterionVersion } from "../schema/evaluation-criterion";
import {
  pointPackage,
  pointPackageComponentVersion,
  pointPackageVersion,
} from "../schema/point-package";
import { latestVersion as latestCriterionVersion } from "./d1-evaluation-criterion-repository";
import { saveIdempotencyResultQueries } from "./d1-idempotency-result-repository";

/**
 * パッケージのOrganizationの`name`。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
const ORGANIZATION_NAME = "point-package";

/**
 * D1の`point_package`・`point_package_version`・`point_package_component_version`を保存先とする、パッケージの保存先。
 * 作成・削除では、対象のOrganizationと管理者所属も同じbatchで扱う。
 * 構成要素は件数によらず1つのパラメーターで渡すため、JSONの配列を`json_each()`で展開する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../http/routes/point-package-routes.worker.test.ts
 */
export class D1PointPackageRepository implements PointPackageRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async find(id: string): Promise<PointPackage | null> {
    const latestVersion = this.db
      .select({ id: pointPackageVersion.id, effectiveAt: pointPackageVersion.effectiveAt })
      .from(pointPackageVersion)
      .where(eq(pointPackageVersion.pointPackageId, id))
      .orderBy(desc(pointPackageVersion.effectiveAt))
      .limit(1);
    const latestVersionId = sql`(SELECT ${pointPackageVersion.id} FROM ${pointPackageVersion} WHERE ${pointPackageVersion.pointPackageId} = ${id} ORDER BY ${pointPackageVersion.effectiveAt} DESC LIMIT 1)`;
    const [rows, versions, components] = await this.db.batch([
      this.db.select().from(pointPackage).where(eq(pointPackage.id, id)),
      latestVersion,
      this.db
        .select(componentColumns)
        .from(pointPackageComponentVersion)
        .where(eq(pointPackageComponentVersion.pointPackageVersionId, latestVersionId))
        .orderBy(asc(pointPackageComponentVersion.displayOrder)),
    ]);
    const [row] = rows;
    const [version] = versions;
    if (row === undefined || version === undefined) return null;
    const { relatedUrls, ...columns } = row;
    return {
      ...columns,
      relatedUrl: relatedUrls,
      components: components.map(toComponent),
      latestVersion: version,
    };
  }

  async listVersions(pointPackageIds: readonly string[]): Promise<PointPackageVersionHeader[]> {
    return this.db
      .select({
        id: pointPackageVersion.id,
        pointPackageId: pointPackageVersion.pointPackageId,
        status: pointPackageVersion.status,
        effectiveAt: pointPackageVersion.effectiveAt,
      })
      .from(pointPackageVersion)
      .where(isOneOfIds(pointPackageVersion.pointPackageId, pointPackageIds));
  }

  async listComponents(versionIds: readonly string[]): Promise<PointPackageVersionComponent[]> {
    const rows = await this.db
      .select({
        ...componentColumns,
        pointPackageVersionId: pointPackageComponentVersion.pointPackageVersionId,
      })
      .from(pointPackageComponentVersion)
      .where(isOneOfIds(pointPackageComponentVersion.pointPackageVersionId, versionIds));
    return rows.map((row) => ({
      ...toComponent(row),
      pointPackageVersionId: row.pointPackageVersionId,
    }));
  }

  async findComponentTargets(
    viewerId: string | null,
    components: readonly Pick<PointPackageComponent, "type" | "id">[],
  ): Promise<Map<string, ComponentTarget>> {
    const idsOf = (type: PointPackageComponent["type"]) => [
      ...new Set(components.filter((component) => component.type === type).map(({ id }) => id)),
    ];
    const [axes, packages] = await this.db.batch([
      this.db
        .select({
          id: evaluationCriterion.id,
          name: evaluationCriterion.name,
          status: evaluationCriterion.status,
          isPublic: evaluationCriterion.isPublic,
          buyNowEnabled: evaluationCriterion.buyNowEnabled,
          minimumUnit: evaluationCriterionVersion.minimumUnit,
          manageable: this.canManage(viewerId, evaluationCriterion.organizationId),
        })
        .from(evaluationCriterion)
        .innerJoin(
          evaluationCriterionVersion,
          and(
            eq(evaluationCriterionVersion.evaluationCriterionId, evaluationCriterion.id),
            eq(evaluationCriterionVersion.effectiveAt, latestCriterionVersion),
          ),
        )
        .where(isOneOfIds(evaluationCriterion.id, idsOf("AXIS"))),
      this.db
        .select({
          id: pointPackage.id,
          name: pointPackage.name,
          status: pointPackage.status,
          isPublic: pointPackage.isPublic,
          manageable: this.canManage(viewerId, pointPackage.organizationId),
        })
        .from(pointPackage)
        .where(isOneOfIds(pointPackage.id, idsOf("PACKAGE"))),
    ]);
    const targets: ComponentTarget[] = [
      ...axes.map((row) => ({ ...row, type: "AXIS" as const, manageable: row.manageable === 1 })),
      ...packages.map((row) => ({
        ...row,
        type: "PACKAGE" as const,
        manageable: row.manageable === 1,
      })),
    ];
    return new Map(targets.map((target) => [componentKeyOf(target), target]));
  }

  async create(
    { id, settings, actorId, now }: NewPointPackage,
    result: IdempotencyResult,
  ): Promise<void> {
    const organizationId = generateStandardId();
    const versionId = createPrefixedId("pkgver");
    const { relatedUrl, components, ...columns } = settings;
    await this.db.batch([
      this.db.insert(organization).values({
        id: organizationId,
        name: ORGANIZATION_NAME,
        slug: `${ORGANIZATION_NAME}-${id}`,
        createdAt: new Date(now),
      }),
      this.db.insert(pointPackage).values({
        id,
        organizationId,
        ...columns,
        relatedUrls: relatedUrl,
        updatedByUserId: actorId,
        createdAt: now,
        updatedAt: now,
      }),
      this.db.insert(member).values({
        id: generateStandardId(),
        organizationId,
        userId: actorId,
        role: POINT_PACKAGE_ADMIN_ROLE,
        createdAt: new Date(now),
      }),
      this.db.insert(pointPackageVersion).values({
        id: versionId,
        pointPackageId: id,
        status: settings.status,
        effectiveAt: now,
      }),
      this.insertComponents(versionId, components),
      ...saveIdempotencyResultQueries(this.db, result),
    ]);
  }

  async update({
    id,
    expectedVersion,
    settings,
    actorId,
    now,
    compositionChange,
  }: PointPackageUpdate): Promise<boolean> {
    const { name, description, relatedUrl, status, isPublic, components } = settings;
    const isExpectedVersion = and(
      eq(pointPackage.id, id),
      eq(pointPackage.version, expectedVersion),
    );
    const updatePackage = this.db
      .update(pointPackage)
      .set({
        name,
        description,
        relatedUrls: relatedUrl,
        status,
        isPublic,
        version: expectedVersion + 1,
        updatedByUserId: actorId,
        updatedAt: now,
      })
      .where(isExpectedVersion);
    if (compositionChange === null) {
      const result = await updatePackage;
      return result.meta.changes > 0;
    }
    // 構成の変更は、本体の更新より前に同じ条件で判定し、更新と一緒にだけ反映する。
    const expected = exists(
      this.db.select({ id: pointPackage.id }).from(pointPackage).where(isExpectedVersion),
    );
    if (compositionChange.kind === "REORDER") {
      const [, result] = await this.db.batch([
        this.db
          .update(pointPackageComponentVersion)
          .set({
            displayOrder: sql`(SELECT key FROM json_each(${JSON.stringify(components.map(componentKeyOf))}) WHERE value = ${pointPackageComponentVersion.componentType} || ':' || coalesce(${pointPackageComponentVersion.evaluationCriterionId}, ${pointPackageComponentVersion.childPointPackageId}))`,
          })
          .where(
            and(
              eq(pointPackageComponentVersion.pointPackageVersionId, compositionChange.versionId),
              expected,
            ),
          ),
        updatePackage,
      ]);
      return result.meta.changes > 0;
    }
    const versionId = createPrefixedId("pkgver");
    const [, , result] = await this.db.batch([
      this.db.insert(pointPackageVersion).select(
        this.db
          .select({
            id: sql`${versionId}`.as("id"),
            pointPackageId: pointPackage.id,
            status: sql`${status}`.as("status"),
            effectiveAt: sql`${compositionChange.effectiveAt}`.as("effective_at"),
          })
          .from(pointPackage)
          .where(isExpectedVersion),
      ),
      this.insertComponents(versionId, components),
      updatePackage,
    ]);
    return result.meta.changes > 0;
  }

  async delete(
    { id, organizationId }: Pick<PointPackage, "id" | "organizationId">,
    expectedVersion: number,
  ): Promise<PointPackageDeletion> {
    if (await this.isReferenced(id)) return "IN_USE";
    // 本体を消せた場合だけ、Organizationを参照するパッケージがなくなり、所属とOrganizationを消す。
    const isOrphaned = notExists(
      this.db
        .select({ id: pointPackage.id })
        .from(pointPackage)
        .where(eq(pointPackage.organizationId, organizationId)),
    );
    try {
      const [result] = await this.db.batch([
        this.db
          .delete(pointPackage)
          .where(and(eq(pointPackage.id, id), eq(pointPackage.version, expectedVersion))),
        this.db.delete(member).where(and(eq(member.organizationId, organizationId), isOrphaned)),
        this.db.delete(organization).where(and(eq(organization.id, organizationId), isOrphaned)),
      ]);
      return result.meta.changes > 0 ? "DELETED" : "VERSION_CONFLICT";
    } catch (error) {
      // 検査の後に参照が加わった場合は、参照元の`RESTRICT`がbatch全体を取り消す。
      if (isForeignKeyViolation(error)) return "IN_USE";
      throw error;
    }
  }

  /**
   * バージョンの構成要素を、表示順を配列の位置として1つの問い合わせで追加する。
   * 追加するバージョンがなければ、何も追加しない。
   */
  private insertComponents(versionId: string, components: readonly PointPackageComponent[]) {
    const rows = JSON.stringify(
      components.map((component) => ({
        id: createPrefixedId("pkgcmp"),
        type: component.type,
        evaluationCriterionId: component.type === "AXIS" ? component.id : null,
        childPointPackageId: component.type === "PACKAGE" ? component.id : null,
        weight: component.weight,
      })),
    );
    return this.db.insert(pointPackageComponentVersion).select(
      sql`SELECT json_extract(value, '$.id'), ${versionId}, json_extract(value, '$.type'),
        json_extract(value, '$.evaluationCriterionId'), json_extract(value, '$.childPointPackageId'),
        json_extract(value, '$.weight'), key
      FROM json_each(${rows})
      WHERE EXISTS (SELECT 1 FROM ${pointPackageVersion} WHERE ${pointPackageVersion.id} = ${versionId})`,
    );
  }

  /**
   * 閲覧者が、指定したOrganizationの対象を管理できるか（所属する管理者か`appAdmin`か）を1か0で返す列を作る。
   * 未ログインの閲覧者は、どの対象も管理できない。
   * D1の結果の列の順を保つため、整数のような名前にならないよう別名を付ける。
   */
  private canManage(viewerId: string | null, organizationId: AnySQLiteColumn): SQL.Aliased<number> {
    if (viewerId === null) return sql<number>`0`.as("manageable");
    return sql<number>`(${or(
      exists(
        this.db
          .select({ id: member.id })
          .from(member)
          .where(and(eq(member.organizationId, organizationId), eq(member.userId, viewerId))),
      ),
      exists(
        this.db
          .select({ id: user.id })
          .from(user)
          .where(and(eq(user.id, viewerId), eq(user.role, APP_ADMIN_ROLE))),
      ),
    )})`.as("manageable");
  }

  /**
   * パッケージを参照する行があるかを、参照元の一覧から1回の問い合わせで判定する。
   * 他のパッケージの全バージョンの構成と、全利用者の本人設定の全バージョンを参照元とする。
   */
  private async isReferenced(id: string): Promise<boolean> {
    const references = [
      this.db
        .select({ id: pointPackageComponentVersion.id })
        .from(pointPackageComponentVersion)
        .where(eq(pointPackageComponentVersion.childPointPackageId, id)),
      this.db
        .select({ id: autoDistributionTargetVersion.pointPackageId })
        .from(autoDistributionTargetVersion)
        .where(eq(autoDistributionTargetVersion.pointPackageId, id)),
    ];
    const row = await this.db
      .select({ referenced: sql<number>`1` })
      .from(sql`(SELECT 1)`)
      .where(or(...references.map((reference) => exists(reference))))
      .get();
    return row !== undefined;
  }
}

// --------------------------------------------------

/**
 * 構成要素の行から読む列。
 */
const componentColumns = {
  type: pointPackageComponentVersion.componentType,
  evaluationCriterionId: pointPackageComponentVersion.evaluationCriterionId,
  childPointPackageId: pointPackageComponentVersion.childPointPackageId,
  weight: pointPackageComponentVersion.weight,
};

/**
 * 構成要素の行を、種類とIDの組の構成要素にする。
 * 行の`CHECK`により、種類に対応するIDの列だけが値を持つ。
 */
function toComponent(row: {
  type: PointPackageComponent["type"];
  evaluationCriterionId: string | null;
  childPointPackageId: string | null;
  weight: number;
}): PointPackageComponent {
  return {
    type: row.type,
    id: (row.evaluationCriterionId ?? row.childPointPackageId)!,
    weight: row.weight,
  };
}

/**
 * 列の値が、指定したIDのいずれかであるという条件を作る。
 * IDの数によらず1つのパラメーターで渡すため、IDの配列を`json_each()`で展開する。
 */
function isOneOfIds(column: AnySQLiteColumn, ids: readonly string[]): SQL {
  return sql`${column} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`;
}
