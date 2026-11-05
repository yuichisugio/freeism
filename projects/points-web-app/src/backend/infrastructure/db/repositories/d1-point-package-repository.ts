import { and, asc, desc, eq, exists, lte, notExists, sql, type SQL } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { alias, type AnySQLiteColumn } from "drizzle-orm/sqlite-core";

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
import type {
  ComponentTarget,
  NewPointPackage,
  PointPackageDeletion,
  PointPackageRepository,
  PointPackageUpdate,
} from "../../../usecases/ports/point-package-repository";
import { generateStandardId } from "../../auth/auth-options";
import { isForeignKeyViolation } from "../d1-errors";
import { member, organization } from "../schema/auth";
import { evaluationCriterion, evaluationCriterionVersion } from "../schema/evaluation-criterion";
import {
  pointPackage,
  pointPackageComponentVersion,
  pointPackageVersion,
} from "../schema/point-package";
import { latestVersion as latestCriterionVersion } from "./d1-evaluation-criterion-repository";
import { saveIdempotencyResultQueries } from "./d1-idempotency-result-repository";
import { targetStatusNotificationQuery } from "./d1-notification-queries";
import { manageableBy } from "./manageable-sql";

/**
 * パッケージのOrganizationの`name`。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
const ORGANIZATION_NAME = "point-package";

/**
 * D1の`point_package`・`point_package_version`・`point_package_component_version`を保存先とする、パッケージの保存先。
 * 作成・削除では、対象のOrganizationと管理者所属も同じbatchで扱う。
 * 停止・再開・削除では、状態の変更の通知も同じbatchで保存する。
 * 構成要素は件数によらず1つのパラメーターで渡すため、JSONの配列を`json_each()`で展開する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../http/routes/point-package-routes.worker.test.ts
 * @see ./d1-point-package-repository.worker.test.ts
 * @see ../../../http/routes/target-status-notification.worker.test.ts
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

  async listEffectiveVersions(
    pointPackageIds: readonly string[],
    referenceAt: number,
  ): Promise<PointPackageVersionHeader[]> {
    // 入力のIDごとに、索引`(point_package_id, effective_at)`で基準時刻以下の最新の1件だけを探す。
    const effective = alias(pointPackageVersion, "effective");
    const effectiveVersionId = this.db
      .select({ id: effective.id })
      .from(effective)
      .where(
        and(eq(effective.pointPackageId, sql`ids.value`), lte(effective.effectiveAt, referenceAt)),
      )
      .orderBy(desc(effective.effectiveAt))
      .limit(1);
    return this.db
      .select({
        id: pointPackageVersion.id,
        pointPackageId: pointPackageVersion.pointPackageId,
        status: pointPackageVersion.status,
        effectiveAt: pointPackageVersion.effectiveAt,
      })
      .from(sql`json_each(${JSON.stringify(pointPackageIds)}) AS ids`)
      .innerJoin(pointPackageVersion, eq(pointPackageVersion.id, effectiveVersionId));
  }

  async listComponents(
    versionIds: readonly string[],
    limit: number,
  ): Promise<PointPackageVersionComponent[]> {
    const rows = await this.db
      .select({
        ...componentColumns,
        pointPackageVersionId: pointPackageComponentVersion.pointPackageVersionId,
      })
      .from(pointPackageComponentVersion)
      .where(isOneOfIds(pointPackageComponentVersion.pointPackageVersionId, versionIds))
      .limit(limit);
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
    statusChanged,
    compositionChange,
  }: PointPackageUpdate): Promise<boolean> {
    const { name, description, relatedUrl, status, isPublic } = settings;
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
    // 通知と構成の変更は、本体の更新より前に同じ条件で判定し、更新と一緒にだけ反映する。
    const statusNotification = statusChanged
      ? [
          targetStatusNotificationQuery(this.db, {
            target: { type: "POINT_PACKAGE", id, name, isPublic },
            status,
            expectedVersion,
            at: now,
          }),
        ]
      : [];
    const [first, ...rest] = [
      ...statusNotification,
      ...this.compositionChangeQueries(isExpectedVersion, settings, compositionChange),
      updatePackage,
    ];
    const results = await this.db.batch([first!, ...rest]);
    return results.at(-1)!.meta.changes > 0;
  }

  /**
   * 構成の変更（表示順の並べ替えか新しいバージョン）を、本体の`version`が更新前の値の場合だけ反映する文を返す。
   * 構成を変えなければ、文を返さない。
   */
  private compositionChangeQueries(
    isExpectedVersion: SQL | undefined,
    { status, components }: Pick<PointPackageUpdate["settings"], "status" | "components">,
    compositionChange: PointPackageUpdate["compositionChange"],
  ) {
    if (compositionChange === null) return [];
    if (compositionChange.kind === "REORDER") {
      const expected = exists(
        this.db.select({ id: pointPackage.id }).from(pointPackage).where(isExpectedVersion),
      );
      return [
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
      ];
    }
    const versionId = createPrefixedId("pkgver");
    return [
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
    ];
  }

  async delete(
    {
      id,
      organizationId,
      name,
      isPublic,
    }: Pick<PointPackage, "id" | "organizationId" | "name" | "isPublic">,
    expectedVersion: number,
    now: number,
  ): Promise<PointPackageDeletion> {
    // 本体を消せた場合だけ、Organizationを参照するパッケージがなくなり、所属とOrganizationを消す。
    const isOrphaned = notExists(
      this.db
        .select({ id: pointPackage.id })
        .from(pointPackage)
        .where(eq(pointPackage.organizationId, organizationId)),
    );
    try {
      // 受信者は、本体と管理者所属を消す直前の関係から決める。
      const [, result] = await this.db.batch([
        targetStatusNotificationQuery(this.db, {
          target: { type: "POINT_PACKAGE", id, name, isPublic },
          status: "DELETED",
          expectedVersion,
          at: now,
        }),
        this.db
          .delete(pointPackage)
          .where(and(eq(pointPackage.id, id), eq(pointPackage.version, expectedVersion))),
        this.db.delete(member).where(and(eq(member.organizationId, organizationId), isOrphaned)),
        this.db.delete(organization).where(and(eq(organization.id, organizationId), isOrphaned)),
      ]);
      return result.meta.changes > 0 ? "DELETED" : "VERSION_CONFLICT";
    } catch (error) {
      // 参照されている場合は、参照元の`RESTRICT`がbatch全体を取り消す。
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
   * 閲覧者が、指定したOrganizationの対象を管理できるかを1か0で返す列を作る。
   * D1の結果の列の順を保つため、整数のような名前にならないよう別名を付ける。
   */
  private canManage(viewerId: string | null, organizationId: AnySQLiteColumn): SQL.Aliased<number> {
    return manageableBy(this.db, viewerId, organizationId).as("manageable");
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
