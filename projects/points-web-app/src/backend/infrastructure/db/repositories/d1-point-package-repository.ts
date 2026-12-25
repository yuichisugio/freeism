import { and, asc, desc, eq, exists, lte, notExists, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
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
  ManagedPointPackage,
  NewPointPackage,
  PointPackageChange,
  PointPackageChangesOutcome,
  PointPackageDeletion,
  PointPackageDeletionTarget,
  PointPackageRepository,
  PointPackageUpdate,
} from "../../../usecases/ports/point-package-repository";
import { generateStandardId } from "../../auth/auth-options";
import { isForeignKeyViolation, isNotNullViolation } from "../d1-errors";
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
 * 1件ずつの作成・更新・削除と、CSVのまとめての変更は、同じ文の組み立てを使う。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../http/routes/point-package-routes.worker.test.ts
 * @see ./d1-point-package-repository.worker.test.ts
 * @see ../../../http/routes/target-status-notification.worker.test.ts
 * @see ../../../http/routes/csv-import-point-packages.worker.test.ts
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

  async findManyForActor(
    ids: readonly string[],
    actorId: string,
  ): Promise<Map<string, ManagedPointPackage>> {
    const [rows, components] = await this.db.batch(
      selectLatestPointPackages(
        this.db,
        (pointPackageId) => isOneOfIds(pointPackageId, ids),
        actorId,
      ),
    );
    return new Map(toManagedPointPackages(rows, components).map((found) => [found.id, found]));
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

  async create(pointPackage: NewPointPackage, result: IdempotencyResult): Promise<void> {
    const [first, ...rest] = [
      ...pointPackageCreateQueries(this.db, pointPackage),
      ...saveIdempotencyResultQueries(this.db, result),
    ];
    await this.db.batch([first!, ...rest]);
  }

  async update(update: PointPackageUpdate): Promise<boolean> {
    const [first, ...rest] = pointPackageUpdateQueries(this.db, update);
    const results = await this.db.batch([first!, ...rest]);
    return results.at(-1)!.meta.changes > 0;
  }

  async delete(
    target: PointPackageDeletionTarget,
    expectedVersion: number,
    now: number,
  ): Promise<PointPackageDeletion> {
    const [notification, deletion, ...rest] = deleteQueries(this.db, target, expectedVersion, now);
    try {
      const [, result] = await this.db.batch([notification, deletion, ...rest]);
      return result.meta.changes > 0 ? "DELETED" : "VERSION_CONFLICT";
    } catch (error) {
      // 参照されている場合は、参照元の`RESTRICT`がbatch全体を取り消す。
      if (isForeignKeyViolation(error)) return "IN_USE";
      throw error;
    }
  }

  async applyChanges(
    changes: readonly PointPackageChange[],
    result: IdempotencyResult,
  ): Promise<PointPackageChangesOutcome> {
    const [first, ...rest] = [
      ...changes.flatMap((change): BatchItem<"sqlite">[] => {
        if (change.action === "CREATE")
          return pointPackageCreateQueries(this.db, change.pointPackage);
        if (change.action === "UPDATE") {
          const { id, expectedVersion } = change.update;
          return [
            pointPackageVersionGuardQuery(this.db, id, expectedVersion),
            ...pointPackageUpdateQueries(this.db, change.update),
          ];
        }
        const { pointPackage: target, expectedVersion, now } = change;
        return [
          pointPackageVersionGuardQuery(this.db, target.id, expectedVersion),
          ...deleteQueries(this.db, target, expectedVersion, now),
        ];
      }),
      ...saveIdempotencyResultQueries(this.db, result),
    ];
    try {
      await this.db.batch([first!, ...rest]);
      return "APPLIED";
    } catch (error) {
      if (isNotNullViolation(error, "point_package.version")) return "VERSION_CONFLICT";
      // 参照されている場合は、参照元の`RESTRICT`がbatch全体を取り消す。
      if (isForeignKeyViolation(error)) return "IN_USE";
      throw error;
    }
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
 * 条件に合うパッケージと、その最新のバージョンの構成を読む2つの問い合わせを作る。
 * 条件は、パッケージのIDの列を受け取って作る。
 * `manageable`は、操作者がそのパッケージを管理できるかとする。
 * 結果は`toManagedPointPackages()`でパッケージにする。
 * 複数の対象の読み出しと、JSONエクスポートで使う。
 */
export function selectLatestPointPackages(
  db: DrizzleD1Database,
  matches: (pointPackageId: AnySQLiteColumn) => SQL,
  actorId: string,
) {
  // パッケージごとに、適用開始時刻が最新のバージョンを1件だけ選ぶ。
  const latest = alias(pointPackageVersion, "latest");
  const latestVersionOf = (pointPackageId: AnySQLiteColumn) =>
    db
      .select({ id: latest.id })
      .from(latest)
      .where(eq(latest.pointPackageId, pointPackageId))
      .orderBy(desc(latest.effectiveAt))
      .limit(1);
  return [
    db
      .select({
        pointPackage,
        manageable: manageableBy(db, actorId, pointPackage.organizationId).as("manageable"),
        // D1のbatchの結果は列名で読むため、本体の`id`と重ならない別名を付ける。
        latestVersion: {
          id: sql<string>`${pointPackageVersion.id}`.as("latest_version_id"),
          effectiveAt: sql<number>`${pointPackageVersion.effectiveAt}`.as("latest_effective_at"),
        },
      })
      .from(pointPackage)
      .innerJoin(
        pointPackageVersion,
        eq(pointPackageVersion.id, sql`(${latestVersionOf(pointPackage.id)})`),
      )
      .where(matches(pointPackage.id))
      .orderBy(asc(pointPackage.id)),
    db
      .select({ ...componentColumns, pointPackageId: pointPackageVersion.pointPackageId })
      .from(pointPackageComponentVersion)
      .innerJoin(
        pointPackageVersion,
        eq(pointPackageVersion.id, pointPackageComponentVersion.pointPackageVersionId),
      )
      .where(
        and(
          matches(pointPackageVersion.pointPackageId),
          eq(pointPackageVersion.id, sql`(${latestVersionOf(pointPackageVersion.pointPackageId)})`),
        ),
      )
      .orderBy(asc(pointPackageComponentVersion.displayOrder)),
  ] as const;
}

/**
 * `selectLatestPointPackages()`で読んだ行を、構成を表示順に持つパッケージにする。
 * パッケージはIDの昇順とする。
 */
export function toManagedPointPackages(
  rows: {
    pointPackage: typeof pointPackage.$inferSelect;
    manageable: number;
    latestVersion: { id: string; effectiveAt: number };
  }[],
  components: (Parameters<typeof toComponent>[0] & { pointPackageId: string })[],
): ManagedPointPackage[] {
  const componentsByPackage = Map.groupBy(components, (row) => row.pointPackageId);
  return rows.map(({ pointPackage: { relatedUrls, ...columns }, manageable, latestVersion }) => ({
    ...columns,
    relatedUrl: relatedUrls,
    components: (componentsByPackage.get(columns.id) ?? []).map(toComponent),
    latestVersion,
    manageable: manageable === 1,
  }));
}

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
export function isOneOfIds(column: AnySQLiteColumn, ids: readonly string[]): SQL {
  return sql`${column} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`;
}

/**
 * 本体・Organization・作成者の管理者所属・最初のバージョンと構成を作る文を返す。
 */
export function pointPackageCreateQueries(
  db: DrizzleD1Database,
  { id, settings, actorId, now }: NewPointPackage,
): BatchItem<"sqlite">[] {
  const organizationId = generateStandardId();
  const versionId = createPrefixedId("pkgver");
  const { relatedUrl, components, ...columns } = settings;
  return [
    db.insert(organization).values({
      id: organizationId,
      name: ORGANIZATION_NAME,
      slug: `${ORGANIZATION_NAME}-${id}`,
      createdAt: new Date(now),
    }),
    db.insert(pointPackage).values({
      id,
      organizationId,
      ...columns,
      relatedUrls: relatedUrl,
      updatedByUserId: actorId,
      createdAt: now,
      updatedAt: now,
    }),
    db.insert(member).values({
      id: generateStandardId(),
      organizationId,
      userId: actorId,
      role: POINT_PACKAGE_ADMIN_ROLE,
      createdAt: new Date(now),
    }),
    db.insert(pointPackageVersion).values({
      id: versionId,
      pointPackageId: id,
      status: settings.status,
      effectiveAt: now,
    }),
    insertComponents(db, versionId, components),
  ];
}

/**
 * 現在の`version`が`expectedVersion`の場合だけ、設定と構成を更新する文を返す。
 * 利用状態を変える場合の通知と、構成の変更も、同じ条件で本体の更新より前に置く。
 * 最後の文を本体の更新とし、その変更件数で更新できたかを判定できる。
 */
export function pointPackageUpdateQueries(
  db: DrizzleD1Database,
  {
    id,
    expectedVersion,
    settings,
    actorId,
    now,
    statusChanged,
    compositionChange,
  }: PointPackageUpdate,
): BatchItem<"sqlite">[] {
  const { name, description, relatedUrl, status, isPublic } = settings;
  const isExpectedVersion = and(eq(pointPackage.id, id), eq(pointPackage.version, expectedVersion));
  const updatePackage = db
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
        targetStatusNotificationQuery(db, {
          target: { type: "POINT_PACKAGE", id, name, isPublic },
          status,
          expectedVersion,
          at: now,
        }),
      ]
    : [];
  return [
    ...statusNotification,
    ...compositionChangeQueries(db, isExpectedVersion, settings, compositionChange),
    updatePackage,
  ];
}

/**
 * 構成の変更（表示順の並べ替えか新しいバージョン）を、本体の`version`が更新前の値の場合だけ反映する文を返す。
 * 構成を変えなければ、文を返さない。
 */
function compositionChangeQueries(
  db: DrizzleD1Database,
  isExpectedVersion: SQL | undefined,
  { status, components }: Pick<PointPackageUpdate["settings"], "status" | "components">,
  compositionChange: PointPackageUpdate["compositionChange"],
): BatchItem<"sqlite">[] {
  if (compositionChange === null) return [];
  if (compositionChange.kind === "REORDER") {
    const expected = exists(
      db.select({ id: pointPackage.id }).from(pointPackage).where(isExpectedVersion),
    );
    return [
      db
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
    db.insert(pointPackageVersion).select(
      db
        .select({
          id: sql`${versionId}`.as("id"),
          pointPackageId: pointPackage.id,
          status: sql`${status}`.as("status"),
          effectiveAt: sql`${compositionChange.effectiveAt}`.as("effective_at"),
        })
        .from(pointPackage)
        .where(isExpectedVersion),
    ),
    insertComponents(db, versionId, components),
  ];
}

/**
 * 現在の`version`が`expectedVersion`の場合だけ、本体（バージョンと構成を含む）・管理者所属・Organizationを削除する文を返す。
 * 削除する直前の共同管理者と関係ユーザーへの通知を最初に、本体の削除を2番目に置き、その変更件数で削除できたかを判定できる。
 * 参照されているパッケージの削除は、参照元の`RESTRICT`によりbatch全体を取り消す。
 */
function deleteQueries(
  db: DrizzleD1Database,
  { id, organizationId, name, isPublic }: PointPackageDeletionTarget,
  expectedVersion: number,
  now: number,
): [BatchItem<"sqlite">, BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] {
  // 本体を消せた場合だけ、Organizationを参照するパッケージがなくなり、所属とOrganizationを消す。
  const isOrphaned = notExists(
    db
      .select({ id: pointPackage.id })
      .from(pointPackage)
      .where(eq(pointPackage.organizationId, organizationId)),
  );
  return [
    // 受信者は、本体と管理者所属を消す直前の関係から決める。
    targetStatusNotificationQuery(db, {
      target: { type: "POINT_PACKAGE", id, name, isPublic },
      status: "DELETED",
      expectedVersion,
      at: now,
    }),
    db
      .delete(pointPackage)
      .where(and(eq(pointPackage.id, id), eq(pointPackage.version, expectedVersion))),
    db.delete(member).where(and(eq(member.organizationId, organizationId), isOrphaned)),
    db.delete(organization).where(and(eq(organization.id, organizationId), isOrphaned)),
  ];
}

/**
 * まとめての変更で、パッケージの現在の`version`が`expectedVersion`と違えば`version`をNULLにする文を返す。
 * NOT NULLの違反で、同じbatchの全部の変更を取り消す。
 */
export function pointPackageVersionGuardQuery(
  db: DrizzleD1Database,
  id: string,
  expectedVersion: number,
): BatchItem<"sqlite"> {
  return db
    .update(pointPackage)
    .set({
      version: sql`CASE WHEN ${pointPackage.version} = ${expectedVersion} THEN ${pointPackage.version} END`,
    })
    .where(eq(pointPackage.id, id));
}

/**
 * バージョンの構成要素を、表示順を配列の位置として1つの問い合わせで追加する文を返す。
 * 追加するバージョンがなければ、何も追加しない。
 */
function insertComponents(
  db: DrizzleD1Database,
  versionId: string,
  components: readonly PointPackageComponent[],
): BatchItem<"sqlite"> {
  const rows = JSON.stringify(
    components.map((component) => ({
      id: createPrefixedId("pkgcmp"),
      type: component.type,
      evaluationCriterionId: component.type === "AXIS" ? component.id : null,
      childPointPackageId: component.type === "PACKAGE" ? component.id : null,
      weight: component.weight,
    })),
  );
  return db.insert(pointPackageComponentVersion).select(
    sql`SELECT json_extract(value, '$.id'), ${versionId}, json_extract(value, '$.type'),
      json_extract(value, '$.evaluationCriterionId'), json_extract(value, '$.childPointPackageId'),
      json_extract(value, '$.weight'), key
    FROM json_each(${rows})
    WHERE EXISTS (SELECT 1 FROM ${pointPackageVersion} WHERE ${pointPackageVersion.id} = ${versionId})`,
  );
}
