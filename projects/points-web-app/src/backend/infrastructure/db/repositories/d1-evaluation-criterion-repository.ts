import { and, eq, exists, notExists, or, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import {
  EVALUATION_CRITERION_ADMIN_ROLE,
  type EvaluationCriterion,
} from "../../../domain/evaluation-criteria/evaluation-criterion";
import type { IdempotencyResult } from "../../../domain/idempotency/idempotency-result";
import { createPrefixedId } from "../../../domain/ids/prefixed-id";
import { formatAmount } from "../../../domain/money/amount";
import type {
  EvaluationCriterionDeletion,
  EvaluationCriterionRepository,
  EvaluationCriterionUpdate,
  NewEvaluationCriterion,
} from "../../../usecases/ports/evaluation-criterion-repository";
import { generateStandardId } from "../../auth/auth-options";
import { member, organization } from "../schema/auth";
import { evaluationCriterion, evaluationCriterionVersion } from "../schema/evaluation-criterion";
import { exchangeRate } from "../schema/exchange-rate";
import { pointPackageComponentVersion } from "../schema/point-package";
import { saveIdempotencyResultQueries } from "./d1-idempotency-result-repository";

/**
 * 評価軸のOrganizationの`name`。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
const ORGANIZATION_NAME = "evaluation-criterion";

/**
 * 評価軸のバージョンのうち、適用開始時刻が最新のもの。
 */
const latestVersion = sql`(SELECT max(${evaluationCriterionVersion.effectiveAt}) FROM ${evaluationCriterionVersion} WHERE ${evaluationCriterionVersion.evaluationCriterionId} = ${evaluationCriterion.id})`;

/**
 * D1の`evaluation_criterion`・`evaluation_criterion_version`を保存先とする、評価軸の保存先。
 * 作成・削除では、対象のOrganizationと管理者所属も同じbatchで扱う。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../http/routes/evaluation-criterion-routes.worker.test.ts
 */
export class D1EvaluationCriterionRepository implements EvaluationCriterionRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async find(id: string): Promise<EvaluationCriterion | null> {
    const row = await this.db
      .select({
        criterion: evaluationCriterion,
        version: {
          autoDistributionMode: evaluationCriterionVersion.autoDistributionMode,
          minimumUnit: evaluationCriterionVersion.minimumUnit,
          effectiveAt: evaluationCriterionVersion.effectiveAt,
        },
      })
      .from(evaluationCriterion)
      .innerJoin(
        evaluationCriterionVersion,
        and(
          eq(evaluationCriterionVersion.evaluationCriterionId, evaluationCriterion.id),
          eq(evaluationCriterionVersion.effectiveAt, latestVersion),
        ),
      )
      .where(eq(evaluationCriterion.id, id))
      .get();
    if (row === undefined) return null;
    const { relatedUrls, ...criterion } = row.criterion;
    return {
      ...criterion,
      relatedUrl: relatedUrls,
      autoDistributionMode: row.version.autoDistributionMode,
      minimumUnit: row.version.minimumUnit,
      latestEffectiveAt: row.version.effectiveAt,
    };
  }

  async create(
    { id, settings, actorId, now }: NewEvaluationCriterion,
    result: IdempotencyResult,
  ): Promise<void> {
    const organizationId = generateStandardId();
    const { relatedUrl, autoDistributionMode, minimumUnit, ...columns } = settings;
    await this.db.batch([
      this.db.insert(organization).values({
        id: organizationId,
        name: ORGANIZATION_NAME,
        slug: `${ORGANIZATION_NAME}-${id}`,
        createdAt: new Date(now),
      }),
      this.db.insert(evaluationCriterion).values({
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
        role: EVALUATION_CRITERION_ADMIN_ROLE,
        createdAt: new Date(now),
      }),
      this.db.insert(evaluationCriterionVersion).values({
        id: createPrefixedId("ecver"),
        evaluationCriterionId: id,
        autoDistributionMode,
        minimumUnit,
        status: settings.status,
        effectiveAt: now,
      }),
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
    nextVersionEffectiveAt,
  }: EvaluationCriterionUpdate): Promise<boolean> {
    const { relatedUrl, autoDistributionMode, minimumUnit, ...columns } = settings;
    const isExpectedVersion = and(
      eq(evaluationCriterion.id, id),
      eq(evaluationCriterion.version, expectedVersion),
    );
    const updateCriterion = this.db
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
    if (nextVersionEffectiveAt === null) {
      const result = await updateCriterion;
      return result.meta.changes > 0;
    }
    // バージョンの追加は、更新より前に同じ条件で判定し、更新と一緒にだけ反映する。
    const [, result] = await this.db.batch([
      this.db.insert(evaluationCriterionVersion).select(
        this.db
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
      updateCriterion,
    ]);
    return result.meta.changes > 0;
  }

  async delete(
    { id, organizationId }: Pick<EvaluationCriterion, "id" | "organizationId">,
    expectedVersion: number,
  ): Promise<EvaluationCriterionDeletion> {
    if (await this.isReferenced(id)) return "IN_USE";
    // 本体を消せた場合だけ、Organizationを参照する評価軸がなくなり、所属とOrganizationを消す。
    const isOrphaned = notExists(
      this.db
        .select({ id: evaluationCriterion.id })
        .from(evaluationCriterion)
        .where(eq(evaluationCriterion.organizationId, organizationId)),
    );
    try {
      const [result] = await this.db.batch([
        this.db
          .delete(evaluationCriterion)
          .where(
            and(eq(evaluationCriterion.id, id), eq(evaluationCriterion.version, expectedVersion)),
          ),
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
   * 評価軸を参照する行があるかを、参照元の一覧から1回の問い合わせで判定する。
   * 参照元の表を加えるときは、この一覧へ加える。
   */
  private async isReferenced(id: string): Promise<boolean> {
    const references = [
      this.db
        .select({ id: pointPackageComponentVersion.id })
        .from(pointPackageComponentVersion)
        .where(eq(pointPackageComponentVersion.evaluationCriterionId, id)),
      this.db
        .select({ id: exchangeRate.sourceEvaluationCriterionId })
        .from(exchangeRate)
        .where(
          or(
            eq(exchangeRate.sourceEvaluationCriterionId, id),
            eq(exchangeRate.targetEvaluationCriterionId, id),
          ),
        ),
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
 * D1の外部キー制約の違反による失敗かを判定する。
 * Drizzleは、D1の例外を`cause`に持つ例外で包む。
 */
function isForeignKeyViolation(error: unknown): boolean {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  return cause instanceof Error && cause.message.includes("FOREIGN KEY constraint failed");
}
