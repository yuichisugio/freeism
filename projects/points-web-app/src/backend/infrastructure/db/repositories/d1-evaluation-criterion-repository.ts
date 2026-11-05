import { and, eq, notExists, sql } from "drizzle-orm";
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
import { isForeignKeyViolation } from "../d1-errors";
import { member, organization } from "../schema/auth";
import { evaluationCriterion, evaluationCriterionVersion } from "../schema/evaluation-criterion";
import { saveIdempotencyResultQueries } from "./d1-idempotency-result-repository";
import { targetStatusNotificationQuery } from "./d1-notification-queries";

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
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../http/routes/evaluation-criterion-routes.worker.test.ts
 * @see ../../../http/routes/target-status-notification.worker.test.ts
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
    // 通知とバージョンの追加は、更新より前に同じ条件で判定し、更新と一緒にだけ反映する。
    const statusNotification = statusChanged
      ? [
          targetStatusNotificationQuery(this.db, {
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
          ];
    const [first, ...rest] = [...statusNotification, ...versionInsert, updateCriterion];
    const results = await this.db.batch([first!, ...rest]);
    return results.at(-1)!.meta.changes > 0;
  }

  async delete(
    {
      id,
      organizationId,
      name,
      isPublic,
    }: Pick<EvaluationCriterion, "id" | "organizationId" | "name" | "isPublic">,
    expectedVersion: number,
    now: number,
  ): Promise<EvaluationCriterionDeletion> {
    // 本体を消せた場合だけ、Organizationを参照する評価軸がなくなり、所属とOrganizationを消す。
    const isOrphaned = notExists(
      this.db
        .select({ id: evaluationCriterion.id })
        .from(evaluationCriterion)
        .where(eq(evaluationCriterion.organizationId, organizationId)),
    );
    try {
      // 受信者は、本体と管理者所属を消す直前の関係から決める。
      const [, result] = await this.db.batch([
        targetStatusNotificationQuery(this.db, {
          target: { type: "EVALUATION_CRITERION", id, name, isPublic },
          status: "DELETED",
          expectedVersion,
          at: now,
        }),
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
      // 参照されている場合は、参照元の`RESTRICT`がbatch全体を取り消す。
      if (isForeignKeyViolation(error)) return "IN_USE";
      throw error;
    }
  }
}
