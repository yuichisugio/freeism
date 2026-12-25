import { and, eq, notExists, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import {
  EVALUATION_CRITERION_ADMIN_ROLE,
  type EvaluationCriterion,
} from "../../../domain/evaluation-criteria/evaluation-criterion";
import type { IdempotencyResult } from "../../../domain/idempotency/idempotency-result";
import { createPrefixedId } from "../../../domain/ids/prefixed-id";
import { formatAmount } from "../../../domain/money/amount";
import type {
  EvaluationCriterionChange,
  EvaluationCriterionChangesOutcome,
  EvaluationCriterionDeletion,
  EvaluationCriterionDeletionTarget,
  EvaluationCriterionRepository,
  EvaluationCriterionUpdate,
  ManagedEvaluationCriterion,
  NewEvaluationCriterion,
} from "../../../usecases/ports/evaluation-criterion-repository";
import { generateStandardId } from "../../auth/auth-options";
import { isForeignKeyViolation, isNotNullViolation } from "../d1-errors";
import { member, organization } from "../schema/auth";
import { evaluationCriterion, evaluationCriterionVersion } from "../schema/evaluation-criterion";
import { saveIdempotencyResultQueries } from "./d1-idempotency-result-repository";
import { targetStatusNotificationQuery } from "./d1-notification-queries";
import { manageableBy } from "./manageable-sql";

/**
 * 評価軸のOrganizationの`name`。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
const ORGANIZATION_NAME = "evaluation-criterion";

/**
 * 評価軸のバージョンのうち、適用開始時刻が最新のもの。
 * 評価軸の最新の計算条件を読む他の保存先も使う。
 */
export const latestVersion = sql`(SELECT max(${evaluationCriterionVersion.effectiveAt}) FROM ${evaluationCriterionVersion} WHERE ${evaluationCriterionVersion.evaluationCriterionId} = ${evaluationCriterion.id})`;

/**
 * D1の`evaluation_criterion`・`evaluation_criterion_version`を保存先とする、評価軸の保存先。
 * 作成・削除では、対象のOrganizationと管理者所属も同じbatchで扱う。
 * 停止・再開・削除では、状態の変更の通知も同じbatchで保存する。
 * 1件ずつの作成・更新・削除と、CSVのまとめての変更は、同じ文の組み立てを使う。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../http/routes/evaluation-criterion-routes.worker.test.ts
 * @see ../../../http/routes/target-status-notification.worker.test.ts
 * @see ../../../http/routes/csv-import-evaluation-criteria.worker.test.ts
 */
export class D1EvaluationCriterionRepository implements EvaluationCriterionRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async find(id: string): Promise<EvaluationCriterion | null> {
    const row = await this.db
      .select(criterionColumns)
      .from(evaluationCriterion)
      .innerJoin(evaluationCriterionVersion, isLatestVersion)
      .where(eq(evaluationCriterion.id, id))
      .get();
    return row === undefined ? null : toCriterion(row);
  }

  async findManyForActor(
    ids: readonly string[],
    actorId: string,
  ): Promise<Map<string, ManagedEvaluationCriterion>> {
    const rows = await this.db
      .select({
        ...criterionColumns,
        manageable: manageableBy(this.db, actorId, evaluationCriterion.organizationId).mapWith(
          Boolean,
        ),
      })
      .from(evaluationCriterion)
      .innerJoin(evaluationCriterionVersion, isLatestVersion)
      .where(
        sql`${evaluationCriterion.id} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
      );
    return new Map(
      rows.map((row) => [row.criterion.id, { ...toCriterion(row), manageable: row.manageable }]),
    );
  }

  async create(criterion: NewEvaluationCriterion, result: IdempotencyResult): Promise<void> {
    const [first, ...rest] = [
      ...evaluationCriterionCreateQueries(this.db, criterion),
      ...saveIdempotencyResultQueries(this.db, result),
    ];
    await this.db.batch([first!, ...rest]);
  }

  async update(update: EvaluationCriterionUpdate): Promise<boolean> {
    const [first, ...rest] = evaluationCriterionUpdateQueries(this.db, update);
    const results = await this.db.batch([first!, ...rest]);
    return results.at(-1)!.meta.changes > 0;
  }

  async delete(
    criterion: EvaluationCriterionDeletionTarget,
    expectedVersion: number,
    now: number,
  ): Promise<EvaluationCriterionDeletion> {
    const [notification, deletion, ...rest] = deleteQueries(
      this.db,
      criterion,
      expectedVersion,
      now,
    );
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
    changes: readonly EvaluationCriterionChange[],
    result: IdempotencyResult,
  ): Promise<EvaluationCriterionChangesOutcome> {
    const [first, ...rest] = [
      ...changes.flatMap((change): BatchItem<"sqlite">[] => {
        if (change.action === "CREATE")
          return evaluationCriterionCreateQueries(this.db, change.criterion);
        if (change.action === "UPDATE") {
          const { id, expectedVersion } = change.update;
          return [
            evaluationCriterionVersionGuardQuery(this.db, id, expectedVersion),
            ...evaluationCriterionUpdateQueries(this.db, change.update),
          ];
        }
        const { criterion, expectedVersion, now } = change;
        return [
          evaluationCriterionVersionGuardQuery(this.db, criterion.id, expectedVersion),
          ...deleteQueries(this.db, criterion, expectedVersion, now),
        ];
      }),
      ...saveIdempotencyResultQueries(this.db, result),
    ];
    try {
      await this.db.batch([first!, ...rest]);
      return "APPLIED";
    } catch (error) {
      if (isNotNullViolation(error, "evaluation_criterion.version")) return "VERSION_CONFLICT";
      // 参照されている場合は、参照元の`RESTRICT`がbatch全体を取り消す。
      if (isForeignKeyViolation(error)) return "IN_USE";
      throw error;
    }
  }
}

// --------------------------------------------------

/**
 * 評価軸と、最新のバージョンの計算条件の列。
 */
export const criterionColumns = {
  criterion: evaluationCriterion,
  version: {
    autoDistributionMode: evaluationCriterionVersion.autoDistributionMode,
    minimumUnit: evaluationCriterionVersion.minimumUnit,
    effectiveAt: evaluationCriterionVersion.effectiveAt,
  },
};

/**
 * 評価軸に、最新のバージョンを結合する条件。
 */
export const isLatestVersion = and(
  eq(evaluationCriterionVersion.evaluationCriterionId, evaluationCriterion.id),
  eq(evaluationCriterionVersion.effectiveAt, latestVersion),
);

/**
 * 評価軸と最新のバージョンの行を、評価軸にする。
 */
export function toCriterion(row: {
  criterion: typeof evaluationCriterion.$inferSelect;
  version: Pick<EvaluationCriterion, "autoDistributionMode" | "minimumUnit"> & {
    effectiveAt: number;
  };
}): EvaluationCriterion {
  const { relatedUrls, ...criterion } = row.criterion;
  return {
    ...criterion,
    relatedUrl: relatedUrls,
    autoDistributionMode: row.version.autoDistributionMode,
    minimumUnit: row.version.minimumUnit,
    latestEffectiveAt: row.version.effectiveAt,
  };
}

/**
 * 本体・Organization・作成者の管理者所属・最初のバージョンを作る文を返す。
 */
export function evaluationCriterionCreateQueries(
  db: DrizzleD1Database,
  { id, settings, actorId, now }: NewEvaluationCriterion,
): BatchItem<"sqlite">[] {
  const organizationId = generateStandardId();
  const { relatedUrl, autoDistributionMode, minimumUnit, ...columns } = settings;
  return [
    db.insert(organization).values({
      id: organizationId,
      name: ORGANIZATION_NAME,
      slug: `${ORGANIZATION_NAME}-${id}`,
      createdAt: new Date(now),
    }),
    db.insert(evaluationCriterion).values({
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
      role: EVALUATION_CRITERION_ADMIN_ROLE,
      createdAt: new Date(now),
    }),
    db.insert(evaluationCriterionVersion).values({
      id: createPrefixedId("ecver"),
      evaluationCriterionId: id,
      autoDistributionMode,
      minimumUnit,
      status: settings.status,
      effectiveAt: now,
    }),
  ];
}

/**
 * 現在の`version`が`expectedVersion`の場合だけ設定を更新する文を返す。
 * 利用状態を変える場合の通知と、計算条件を変える場合のバージョンの追加も、同じ条件で更新より前に置く。
 * 最後の文を本体の更新とし、その変更件数で更新できたかを判定できる。
 */
export function evaluationCriterionUpdateQueries(
  db: DrizzleD1Database,
  {
    id,
    expectedVersion,
    settings,
    actorId,
    now,
    statusChanged,
    nextVersionEffectiveAt,
  }: EvaluationCriterionUpdate,
): BatchItem<"sqlite">[] {
  const { relatedUrl, autoDistributionMode, minimumUnit, ...columns } = settings;
  const isExpectedVersion = and(
    eq(evaluationCriterion.id, id),
    eq(evaluationCriterion.version, expectedVersion),
  );
  const updateCriterion = db
    .update(evaluationCriterion)
    .set({
      ...columns,
      relatedUrls: relatedUrl,
      version: expectedVersion + 1,
      updatedByUserId: actorId,
      updatedAt: now,
      ...(statusChanged ? { statusChangedByUserId: actorId, statusChangedAt: now } : {}),
    })
    .where(isExpectedVersion);
  // 通知とバージョンの追加は、更新より前に同じ条件で判定し、更新と一緒にだけ反映する。
  const statusNotification = statusChanged
    ? [
        targetStatusNotificationQuery(db, {
          target: {
            type: "EVALUATION_CRITERION",
            id,
            name: settings.name,
            isPublic: settings.isPublic,
          },
          status: settings.status,
          expectedVersion,
          at: now,
        }),
      ]
    : [];
  const versionInsert =
    nextVersionEffectiveAt === null
      ? []
      : [
          db.insert(evaluationCriterionVersion).select(
            db
              .select({
                id: sql`${createPrefixedId("ecver")}`.as("id"),
                evaluationCriterionId: evaluationCriterion.id,
                autoDistributionMode: sql`${autoDistributionMode}`.as("auto_distribution_mode"),
                minimumUnit: sql`${formatAmount(minimumUnit)}`.as("minimum_unit"),
                status: sql`${settings.status}`.as("status"),
                effectiveAt: sql`${nextVersionEffectiveAt}`.as("effective_at"),
              })
              .from(evaluationCriterion)
              .where(isExpectedVersion),
          ),
        ];
  return [...statusNotification, ...versionInsert, updateCriterion];
}

/**
 * 現在の`version`が`expectedVersion`の場合だけ、本体（バージョンを含む）・管理者所属・Organizationを削除する文を返す。
 * 削除する直前の共同管理者と関係ユーザーへの通知を最初に、本体の削除を2番目に置き、その変更件数で削除できたかを判定できる。
 * 参照されている評価軸の削除は、参照元の`RESTRICT`によりbatch全体を取り消す。
 */
function deleteQueries(
  db: DrizzleD1Database,
  { id, organizationId, name, isPublic }: EvaluationCriterionDeletionTarget,
  expectedVersion: number,
  now: number,
): [BatchItem<"sqlite">, BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] {
  // 本体を消せた場合だけ、Organizationを参照する評価軸がなくなり、所属とOrganizationを消す。
  const isOrphaned = notExists(
    db
      .select({ id: evaluationCriterion.id })
      .from(evaluationCriterion)
      .where(eq(evaluationCriterion.organizationId, organizationId)),
  );
  return [
    // 受信者は、本体と管理者所属を消す直前の関係から決める。
    targetStatusNotificationQuery(db, {
      target: { type: "EVALUATION_CRITERION", id, name, isPublic },
      status: "DELETED",
      expectedVersion,
      at: now,
    }),
    db
      .delete(evaluationCriterion)
      .where(and(eq(evaluationCriterion.id, id), eq(evaluationCriterion.version, expectedVersion))),
    db.delete(member).where(and(eq(member.organizationId, organizationId), isOrphaned)),
    db.delete(organization).where(and(eq(organization.id, organizationId), isOrphaned)),
  ];
}

/**
 * まとめての変更で、評価軸の現在の`version`が`expectedVersion`と違えば`version`をNULLにする文を返す。
 * NOT NULLの違反で、同じbatchの全部の変更を取り消す。
 */
export function evaluationCriterionVersionGuardQuery(
  db: DrizzleD1Database,
  id: string,
  expectedVersion: number,
): BatchItem<"sqlite"> {
  return db
    .update(evaluationCriterion)
    .set({
      version: sql`CASE WHEN ${evaluationCriterion.version} = ${expectedVersion} THEN ${evaluationCriterion.version} END`,
    })
    .where(eq(evaluationCriterion.id, id));
}
