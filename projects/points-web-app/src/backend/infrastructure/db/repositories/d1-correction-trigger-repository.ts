import { and, asc, desc, eq, exists, inArray, isNull, or, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { alias } from "drizzle-orm/sqlite-core";

import type { MonthlyEvaluationMode } from "../../../domain/monthly-evaluation-settings/monthly-evaluation-setting";
import { toTicks } from "../../../domain/money/amount-ticks";
import type {
  AccountKey,
  AccountRef,
  AccountState,
} from "../../../domain/points/point-account-plan";
import type {
  CorrectionTriggerCommit,
  CorrectionTriggerCommitOutcome,
  CorrectionTriggerMonthInputs,
  CorrectionTriggerRepository,
  CorrectionTriggerState,
  MonthlyEvaluationOrigin,
} from "../../../usecases/ports/correction-trigger-repository";
import type {
  MonthlyEvaluationSettingVersion,
  SubstitutionInputQuery,
} from "../../../usecases/ports/monthly-evaluation-setting-repository";
import { isUniqueViolation } from "../d1-errors";
import { correctionTrigger } from "../schema/correction-trigger";
import { evaluationCriterionVersion } from "../schema/evaluation-criterion";
import { ledgerFollowUp } from "../schema/ledger-follow-up";
import { monthlyEvaluationSettingVersion } from "../schema/monthly-evaluation-setting";
import { isOriginInitialEntry, pointLedgerEntry } from "../schema/point-ledger";
import {
  finishIdempotencyResultQueries,
  registerLedgerFollowUpQueries,
} from "./d1-ledger-follow-up-queries";
import { recordOriginsAxisQueries } from "./d1-ledger-origin-axis-queries";
import { isOriginPositionInverted, originPositionGuardQueries } from "./d1-ledger-position-queries";
import {
  sourceEvaluationsOf,
  substitutionInputQueries,
} from "./d1-monthly-evaluation-setting-repository";
import {
  findPointAccountStates,
  isPointAccountConflict,
  pointLedgerCommitQueries,
} from "./d1-point-ledger-queries";

/**
 * 評価の元取引の種別。
 */
const EVALUATION_ORIGIN_TYPES = ["DIRECT_EVALUATION", "SUBSTITUTION_EVALUATION"] as const;

/**
 * D1の`correction_trigger`と、契機が読み書きする月別設定のバージョン・`point_ledger_entry`・続きの行を扱う、訂正の契機の保存先。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 * @see ../../../usecases/corrections/advance-correction-trigger.worker.test.ts
 */
export class D1CorrectionTriggerRepository implements CorrectionTriggerRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async listOpenTriggerIds({
    idempotencyResultId,
    limit,
  }: {
    idempotencyResultId?: string;
    limit: number;
  }): Promise<string[]> {
    // 結果を指定すれば索引`(idempotency_result_id)`、しなければ部分索引`(reference_at, id) WHERE completed_at IS NULL`で引く。
    const rows = await this.db
      .select({ id: correctionTrigger.id })
      .from(correctionTrigger)
      .where(
        and(
          idempotencyResultId === undefined
            ? undefined
            : eq(correctionTrigger.idempotencyResultId, idempotencyResultId),
          isNull(correctionTrigger.completedAt),
        ),
      )
      .orderBy(asc(correctionTrigger.referenceAt), asc(correctionTrigger.id))
      .limit(limit);
    return rows.map(({ id }) => id);
  }

  async findTrigger(triggerId: string, unitAt: number): Promise<CorrectionTriggerState | null> {
    const trigger = correctionTrigger;
    const version = monthlyEvaluationSettingVersion;
    const earlier = alias(correctionTrigger, "earlier");
    const sourceTrigger = alias(correctionTrigger, "source_trigger");
    const sourceVersion = alias(monthlyEvaluationSettingVersion, "source_version");
    const unit = alias(evaluationCriterionVersion, "unit");
    const triggerVersion = alias(monthlyEvaluationSettingVersion, "trigger_version");
    // 位置が前で段階1が未完了の契機。
    // 段階1を終えるまで段階2を始めないため、未完了の契機の部分索引で引ける。
    const unfinishedEarlier = and(
      isNull(earlier.completedAt),
      isNull(earlier.correctionsCompletedAt),
      sql`(${earlier.referenceAt}, ${earlier.id}) < (${trigger.referenceAt}, ${trigger.id})`,
    );
    const [triggers, versions] = await this.db.batch([
      this.db
        .select({
          id: trigger.id,
          referenceAt: trigger.referenceAt,
          idempotencyResultId: trigger.idempotencyResultId,
          correctionsCompletedAt: trigger.correctionsCompletedAt,
          versionId: trigger.monthlyEvaluationSettingVersionId,
          earlierCorrections: exists(
            this.db.select({ id: earlier.id }).from(earlier).where(unfinishedEarlier),
          ).mapWith(Boolean),
          sourceCorrections: exists(
            this.db
              .select({ id: earlier.id })
              .from(earlier)
              .where(
                and(
                  unfinishedEarlier,
                  sql`(${earlier.closure} IS NULL OR EXISTS (SELECT 1 FROM json_each(${earlier.closure}) WHERE value ->> '$.evaluationCriterionId' = ${version.sourceEvaluationCriterionId}))`,
                ),
              ),
          ).mapWith(Boolean),
          sourceTrigger: exists(
            this.db
              .select({ id: sourceTrigger.id })
              .from(sourceTrigger)
              .innerJoin(
                sourceVersion,
                eq(sourceVersion.id, sourceTrigger.monthlyEvaluationSettingVersionId),
              )
              .where(
                and(
                  isNull(sourceTrigger.completedAt),
                  eq(
                    sourceVersion.targetEvaluationCriterionId,
                    version.sourceEvaluationCriterionId,
                  ),
                  eq(sourceVersion.evaluationMonth, version.evaluationMonth),
                ),
              ),
          ).mapWith(Boolean),
          minimumUnit: sql<string>`(${this.db
            .select({ minimumUnit: unit.minimumUnit })
            .from(unit)
            .where(
              and(
                eq(unit.evaluationCriterionId, version.targetEvaluationCriterionId),
                sql`${unit.effectiveAt} <= ${unitAt}`,
              ),
            )
            .orderBy(desc(unit.effectiveAt))
            .limit(1)})`,
        })
        .from(trigger)
        .innerJoin(version, eq(version.id, trigger.monthlyEvaluationSettingVersionId))
        .where(and(eq(trigger.id, triggerId), isNull(trigger.completedAt))),
      // 契機の付与先の月と、代用元の同じ月の全バージョン。
      this.db
        .select({
          id: version.id,
          evaluationCriterionId: version.targetEvaluationCriterionId,
          evaluationMonth: version.evaluationMonth,
          evaluationMode: version.evaluationMode,
          sourceEvaluationCriterionId: version.sourceEvaluationCriterionId,
          coefficient: version.coefficient,
          effectiveAt: version.effectiveAt,
        })
        .from(trigger)
        .innerJoin(triggerVersion, eq(triggerVersion.id, trigger.monthlyEvaluationSettingVersionId))
        .innerJoin(
          version,
          and(
            eq(version.evaluationMonth, triggerVersion.evaluationMonth),
            or(
              eq(version.targetEvaluationCriterionId, triggerVersion.targetEvaluationCriterionId),
              eq(version.targetEvaluationCriterionId, triggerVersion.sourceEvaluationCriterionId),
            ),
          ),
        )
        .where(eq(trigger.id, triggerId))
        .orderBy(asc(version.effectiveAt)),
    ]);
    const [row] = triggers;
    if (row === undefined) return null;
    const settingVersions = versions.map((stored): MonthlyEvaluationSettingVersion => ({
      ...stored,
      evaluationMode: stored.evaluationMode as MonthlyEvaluationMode,
    }));
    const applied = settingVersions.find(({ id }) => id === row.versionId)!;
    return {
      id: row.id,
      referenceAt: row.referenceAt,
      idempotencyResultId: row.idempotencyResultId,
      correctionsCompleted: row.correctionsCompletedAt !== null,
      version: applied,
      targetVersions: settingVersions.filter(
        ({ evaluationCriterionId }) => evaluationCriterionId === applied.evaluationCriterionId,
      ),
      sourceVersions: settingVersions.filter(
        ({ evaluationCriterionId }) =>
          evaluationCriterionId === applied.sourceEvaluationCriterionId,
      ),
      waits: {
        earlierCorrections: row.earlierCorrections,
        sourceCorrections: row.sourceCorrections,
        sourceTrigger: row.sourceTrigger,
      },
      targetUnitTicks: toTicks(row.minimumUnit),
    };
  }

  async findMonthInputs(
    { version }: Pick<CorrectionTriggerState, "version">,
    input: SubstitutionInputQuery | null,
  ): Promise<CorrectionTriggerMonthInputs> {
    const { evaluationCriterionId, evaluationMonth } = version;
    const root = alias(pointLedgerEntry, "root");
    const sourceEntry = alias(pointLedgerEntry, "source_entry");
    const originsQuery = this.db
      .select({
        ledgerEntryId: root.id,
        entryType: root.entryType,
        createdAt: root.createdAt,
        substitutionSourceLedgerEntryId: root.substitutionSourceLedgerEntryId,
        substitutionSourceCriterionId: sourceEntry.evaluationCriterionId,
        monthlyEvaluationSettingVersionId: root.monthlyEvaluationSettingVersionId,
      })
      .from(root)
      .leftJoin(sourceEntry, eq(sourceEntry.id, root.substitutionSourceLedgerEntryId))
      .where(
        and(
          eq(root.evaluationCriterionId, evaluationCriterionId),
          eq(root.evaluationMonth, evaluationMonth),
          isOriginInitialEntry(root),
          inArray(root.entryType, EVALUATION_ORIGIN_TYPES),
        ),
      )
      .orderBy(asc(root.createdAt), asc(root.id));
    // 契機のバージョンで作った組の根。
    // 回をまたいで作る組の、確定済みの根を除くために読む。
    const ownRootsQuery = this.db
      .select({
        substitutionSourceLedgerEntryId: root.substitutionSourceLedgerEntryId,
        recipientKey: root.recipientKey,
      })
      .from(root)
      .where(
        and(
          eq(root.evaluationCriterionId, evaluationCriterionId),
          eq(root.evaluationMonth, evaluationMonth),
          eq(root.monthlyEvaluationSettingVersionId, version.id),
          sql`${root.entryType} = 'SUBSTITUTION_EVALUATION' AND ${root.isCorrection} = 0`,
        ),
      );
    if (input === null) {
      const [origins, ownRoots] = await this.db.batch([originsQuery, ownRootsQuery]);
      return monthInputsOf(origins, ownRoots, [], []);
    }
    const followUpOrigin = alias(pointLedgerEntry, "follow_up_origin");
    const [origins, ownRoots, evaluationRows, pendingRows] = await this.db.batch([
      originsQuery,
      ownRootsQuery,
      substitutionInputQueries(this.db, [input])[0]!,
      // 代用元の月の元取引のうち、初回の分配の続きが残るもの。
      this.db
        .select({ originLedgerEntryId: ledgerFollowUp.originLedgerEntryId })
        .from(ledgerFollowUp)
        .innerJoin(followUpOrigin, eq(followUpOrigin.id, ledgerFollowUp.originLedgerEntryId))
        .where(
          and(
            eq(ledgerFollowUp.evaluationCriterionId, input.evaluationCriterionId),
            eq(followUpOrigin.evaluationMonth, input.evaluationMonth),
          ),
        ),
    ]);
    return monthInputsOf(origins, ownRoots, evaluationRows, pendingRows);
  }

  findAccountStates(refs: readonly AccountRef[]): Promise<Map<AccountKey, AccountState>> {
    return findPointAccountStates(this.db, refs);
  }

  async commit({
    trigger,
    committedAt,
    entries,
    accountWrites,
    newOriginLedgerEntryIds,
    sourceEvaluationCriterionId,
    finishesCorrections,
    completes,
  }: CorrectionTriggerCommit): Promise<CorrectionTriggerCommitOutcome> {
    const [firstOrigin, ...restOrigins] = newOriginLedgerEntryIds;
    const { idempotencyResultId } = trigger;
    const queries = [
      // 新しい組の最初の根はどれも元取引の初回行のため、最も前の組の位置より後の元取引・契機がないことを先に確かめる。
      ...(firstOrigin === undefined
        ? []
        : originPositionGuardQueries(this.db, { at: committedAt, id: firstOrigin })),
      ...pointLedgerCommitQueries(this.db, { now: committedAt, entries, accountWrites }),
      // 続きの行は初回行から写すため、初回行の後に入れる。
      ...(firstOrigin === undefined
        ? []
        : [
            ...registerLedgerFollowUpQueries(this.db, {
              idempotencyResultId: idempotencyResultId!,
              originLedgerEntryIds: [firstOrigin, ...restOrigins],
              registeredAt: committedAt,
            }),
            ...recordOriginsAxisQueries(this.db, {
              originLedgerEntryIds: newOriginLedgerEntryIds,
              referenceAt: committedAt,
              kind: "SUBSTITUTION_SOURCE",
              evaluationCriterionId: sourceEvaluationCriterionId!,
            }),
          ]),
      ...(finishesCorrections || completes
        ? [
            this.db
              .update(correctionTrigger)
              .set({
                ...(finishesCorrections ? { correctionsCompletedAt: committedAt } : {}),
                ...(completes ? { completedAt: committedAt } : {}),
              })
              .where(eq(correctionTrigger.id, trigger.id)),
          ]
        : []),
      // 契機の完了の後に、結果に残る続きと契機を判定する。
      ...(completes && idempotencyResultId !== null
        ? finishIdempotencyResultQueries(this.db, { idempotencyResultId, completedAt: committedAt })
        : []),
    ];
    const [first, ...rest] = queries;
    try {
      await this.db.batch([first!, ...rest]);
      return "COMMITTED";
    } catch (error) {
      if (isPointAccountConflict(error)) return "ACCOUNT_CONFLICT";
      if (isOriginPositionInverted(error)) return "POSITION_INVERTED";
      if (isUniqueViolation(error)) return "DUPLICATE_ROWS";
      throw error;
    }
  }
}

// --------------------------------------------------

/**
 * 付与先の月と代用元の月の読み出しの行を、契機の入力にする。
 */
function monthInputsOf(
  origins: readonly (Omit<MonthlyEvaluationOrigin, "entryType"> & { entryType: string })[],
  ownRoots: readonly {
    substitutionSourceLedgerEntryId: string | null;
    recipientKey: string | null;
  }[],
  evaluationRows: Parameters<typeof sourceEvaluationsOf>[0],
  pendingRows: readonly { originLedgerEntryId: string }[],
): CorrectionTriggerMonthInputs {
  const ownGroupRootKeys = new Map<string, Set<string>>();
  for (const { substitutionSourceLedgerEntryId, recipientKey } of ownRoots) {
    // 代用評価の根は、元評価と受取先キーを必ず持つ。
    const keys = ownGroupRootKeys.get(substitutionSourceLedgerEntryId!) ?? new Set<string>();
    keys.add(recipientKey!);
    ownGroupRootKeys.set(substitutionSourceLedgerEntryId!, keys);
  }
  return {
    origins: origins.map((origin) => ({
      ...origin,
      entryType: origin.entryType as MonthlyEvaluationOrigin["entryType"],
    })),
    ownGroupRootKeys,
    evaluations: sourceEvaluationsOf(evaluationRows),
    pendingSourceOriginIds: new Set(
      pendingRows.map(({ originLedgerEntryId }) => originLedgerEntryId),
    ),
  };
}
