import {
  and,
  asc,
  desc,
  eq,
  exists,
  inArray,
  isNull,
  lte,
  ne,
  or,
  type SQL,
  sql,
  type SQLWrapper,
} from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { alias, type AnySQLiteColumn } from "drizzle-orm/sqlite-core";

import {
  type AxisDependency,
  type ClosureAxis,
  comparePositions,
  type LedgerPosition,
} from "../../../domain/distribution/correction-closure";
import type { MonthlyEvaluationMode } from "../../../domain/monthly-evaluation-settings/monthly-evaluation-setting";
import { toTicks } from "../../../domain/money/amount-ticks";
import { pointResultDeltasOf } from "../../../domain/notifications/notification";
import type {
  AccountKey,
  AccountRef,
  AccountState,
} from "../../../domain/points/point-account-plan";
import type {
  CorrectedOrigin,
  CorrectionTriggerCommit,
  CorrectionTriggerCommitOutcome,
  CorrectionTriggerMonthInputs,
  CorrectionTriggerRepository,
  CorrectionTriggerState,
  MonthlyEvaluationOrigin,
  MonthlyEvaluationTriggerState,
  OriginCorrectionCommit,
  OriginCorrectionCommitOutcome,
  ReceiptTriggerState,
  SweepCandidate,
} from "../../../usecases/ports/correction-trigger-repository";
import type {
  MonthlyEvaluationSettingVersion,
  SubstitutionInputQuery,
} from "../../../usecases/ports/monthly-evaluation-setting-repository";
import { isNotNullViolation, isUniqueViolation } from "../d1-errors";
import { correctionTrigger } from "../schema/correction-trigger";
import { evaluationCriterionVersion } from "../schema/evaluation-criterion";
import { ledgerFollowUp } from "../schema/ledger-follow-up";
import { monthlyEvaluationSettingVersion } from "../schema/monthly-evaluation-setting";
import { isOriginInitialEntry, pointLedgerEntry } from "../schema/point-ledger";
import {
  finishIdempotencyResultQueries,
  registerLedgerFollowUpQueries,
} from "./d1-ledger-follow-up-queries";
import { effectiveCriterionVersionIdQuery } from "./d1-distribution-repository";
import { recordOriginAxesQueries, recordOriginsAxisQueries } from "./d1-ledger-origin-axis-queries";
import { isOriginPositionInverted, originPositionGuardQueries } from "./d1-ledger-position-queries";
import { pointResultNotificationQueries } from "./d1-notification-queries";
import {
  CONTRIBUTION_ENTRY_TYPES,
  identitySql,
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
 * @see ../../../usecases/corrections/advance-origin-correction.worker.test.ts
 */
export class D1CorrectionTriggerRepository implements CorrectionTriggerRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async listOpenTriggerIds({
    idempotencyResultId,
    before,
    limit,
  }: {
    idempotencyResultId?: string;
    before?: LedgerPosition;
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
          before === undefined
            ? undefined
            : sql`(${correctionTrigger.referenceAt}, ${correctionTrigger.id}) < (${before.at}, ${before.id})`,
          isNull(correctionTrigger.completedAt),
        ),
      )
      .orderBy(asc(correctionTrigger.referenceAt), asc(correctionTrigger.id))
      .limit(limit);
    return rows.map(({ id }) => id);
  }

  async findEarliestOpenPosition(idempotencyResultId: string): Promise<LedgerPosition | null> {
    // 結果の契機は索引`(idempotency_result_id)`、続きは索引`(idempotency_result_id, reference_at, origin_ledger_entry_id)`で引く。
    const positions = sql`
      SELECT reference_at AS at, id FROM correction_trigger
      WHERE idempotency_result_id = ${idempotencyResultId} AND completed_at IS NULL
      UNION ALL
      SELECT reference_at, origin_ledger_entry_id FROM ledger_follow_up
      WHERE idempotency_result_id = ${idempotencyResultId}`;
    const [earliest] = await this.db
      .select({ at: sql<number>`positions.at`, id: sql<string>`positions.id` })
      .from(sql`(${positions}) AS positions`)
      .orderBy(sql`positions.at`, sql`positions.id`)
      .limit(1);
    return earliest ?? null;
  }

  async findTrigger(triggerId: string, unitAt: number): Promise<CorrectionTriggerState | null> {
    const trigger = correctionTrigger;
    const version = monthlyEvaluationSettingVersion;
    const earlier = alias(correctionTrigger, "earlier");
    const sourceChanging = alias(correctionTrigger, "source_changing");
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
    const [triggers, versions, earlierTriggers] = await this.db.batch([
      this.db
        .select({
          id: trigger.id,
          referenceAt: trigger.referenceAt,
          idempotencyResultId: trigger.idempotencyResultId,
          correctionsCompletedAt: trigger.correctionsCompletedAt,
          closure: trigger.closure,
          sweepReferenceAt: trigger.sweepReferenceAt,
          sweepOriginLedgerEntryId: trigger.sweepOriginLedgerEntryId,
          pendingGroupOriginLedgerEntryId: trigger.pendingGroupOriginLedgerEntryId,
          kind: trigger.kind,
          receiptLedgerEntryId: trigger.receiptLedgerEntryId,
          seeds: trigger.seeds,
          versionId: trigger.monthlyEvaluationSettingVersionId,
          sourceCorrections: exists(
            this.db
              .select({ id: sourceChanging.id })
              .from(sourceChanging)
              .where(
                sourceChangingCondition(
                  sourceChanging,
                  trigger.id,
                  version.sourceEvaluationCriterionId,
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
          minimumUnit: sql<string | null>`(${this.db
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
        // 受領の契機は月別設定のバージョンを持たないため、外部結合にする。
        .leftJoin(version, eq(version.id, trigger.monthlyEvaluationSettingVersionId))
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
      // 位置が前で段階1が未完了の契機の閉包。
      this.db
        .select({ closure: earlier.closure })
        .from(trigger)
        .innerJoin(earlier, unfinishedEarlier)
        .where(eq(trigger.id, triggerId)),
    ]);
    const [row] = triggers;
    if (row === undefined) return null;
    const progress = {
      id: row.id,
      referenceAt: row.referenceAt,
      idempotencyResultId: row.idempotencyResultId,
      correctionsCompleted: row.correctionsCompletedAt !== null,
      closure: row.closure,
      sweepCursor:
        row.sweepReferenceAt === null
          ? null
          : { at: row.sweepReferenceAt, id: row.sweepOriginLedgerEntryId! },
      earlierClosures: earlierTriggers.map(({ closure }) => closure),
      pendingGroupOriginLedgerEntryId: row.pendingGroupOriginLedgerEntryId,
    };
    if (row.kind === "RECEIPT") {
      // 受領の契機は、代表行と種を必ず持つ（CHECKで保つ）。
      return {
        ...progress,
        kind: row.kind,
        receiptLedgerEntryId: row.receiptLedgerEntryId!,
        seeds: row.seeds!,
        waits: {
          earlierCorrections: earlierTriggers.length > 0,
          sourceCorrections: false,
          sourceTrigger: false,
        },
      };
    }
    const settingVersions = versions.map((stored): MonthlyEvaluationSettingVersion => ({
      ...stored,
      evaluationMode: stored.evaluationMode as MonthlyEvaluationMode,
    }));
    const applied = settingVersions.find(({ id }) => id === row.versionId)!;
    return {
      ...progress,
      kind: row.kind,
      version: applied,
      targetVersions: settingVersions.filter(
        ({ evaluationCriterionId }) => evaluationCriterionId === applied.evaluationCriterionId,
      ),
      sourceVersions: settingVersions.filter(
        ({ evaluationCriterionId }) =>
          evaluationCriterionId === applied.sourceEvaluationCriterionId,
      ),
      waits: {
        earlierCorrections: earlierTriggers.length > 0,
        sourceCorrections: row.sourceCorrections,
        sourceTrigger: row.sourceTrigger,
      },
      targetUnitTicks: toTicks(row.minimumUnit!),
    };
  }

  async findMonthInputs(
    { version }: Pick<MonthlyEvaluationTriggerState, "version">,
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
    pendingGroupOriginLedgerEntryId,
    finishesCorrections,
    completes,
  }: CorrectionTriggerCommit): Promise<CorrectionTriggerCommitOutcome> {
    const [firstOrigin, ...restOrigins] = newOriginLedgerEntryIds;
    const { idempotencyResultId } = trigger;
    const queries = [
      ...(firstOrigin === undefined
        ? []
        : [
            // 根を読んだ後に代用元の軸を変え得る契機ができていれば、NOT NULLの違反でbatch全体を取り消す。
            this.db
              .update(correctionTrigger)
              .set({ createdAt: sql`NULL` })
              .where(
                sourceChangingCondition(
                  correctionTrigger,
                  trigger.id,
                  sourceEvaluationCriterionId!,
                ),
              ),
            // 新しい組の最初の根はどれも元取引の初回行のため、最も前の組の位置より後の元取引・契機がないことを先に確かめる。
            ...originPositionGuardQueries(this.db, { at: committedAt, id: firstOrigin }),
          ]),
      ...pointLedgerCommitQueries(this.db, { now: committedAt, entries, accountWrites }),
      // 新しい代用評価の組は、組の分配の続きと同じく、月別設定の冪等性の結果を確定元にする。
      ...(idempotencyResultId === null
        ? []
        : pointResultNotificationQueries(this.db, {
            sourceId: idempotencyResultId,
            operation: "SUBSTITUTION",
            at: committedAt,
            deltas: pointResultDeltasOf(entries),
          })),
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
      this.db
        .update(correctionTrigger)
        .set({
          pendingGroupOriginLedgerEntryId,
          ...(finishesCorrections ? { correctionsCompletedAt: committedAt } : {}),
          ...(completes ? { completedAt: committedAt } : {}),
        })
        .where(eq(correctionTrigger.id, trigger.id)),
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
      if (isNotNullViolation(error, "correction_trigger.created_at")) return "SOURCE_CHANGING";
      if (isUniqueViolation(error)) return "DUPLICATE_ROWS";
      throw error;
    }
  }

  async findClosureDependencies(
    trigger: LedgerPosition,
    closure: readonly ClosureAxis[],
  ): Promise<AxisDependency[]> {
    const earliest = closure
      .map(({ from }) => from)
      .reduce((left, right) => (comparePositions(left, right) <= 0 ? left : right));
    // 配る軸ごとに位置が最も前の1件だけを返し、広げる計算に要る行に絞る。
    // 軸の行は索引`(evaluation_criterion_id, reference_at, origin_ledger_entry_id)`、続きの行は索引`(reference_at, origin_ledger_entry_id)`で引く。
    const dependencies = sql`
      SELECT read_id, distributed_id, at, id FROM (
        SELECT axis.evaluation_criterion_id AS read_id, origin.evaluation_criterion_id AS distributed_id,
          axis.reference_at AS at, axis.origin_ledger_entry_id AS id,
          row_number() OVER (
            PARTITION BY origin.evaluation_criterion_id ORDER BY axis.reference_at, axis.origin_ledger_entry_id
          ) AS rank
        FROM json_each(${JSON.stringify(closure)}) AS closure
        JOIN ledger_origin_axis AS axis
          ON axis.evaluation_criterion_id = closure.value ->> '$.evaluationCriterionId'
          AND (axis.reference_at, axis.origin_ledger_entry_id) >= (closure.value ->> '$.from.at', closure.value ->> '$.from.id')
          AND (axis.reference_at, axis.origin_ledger_entry_id) < (${trigger.at}, ${trigger.id})
        JOIN point_ledger_entry AS origin ON origin.id = axis.origin_ledger_entry_id
        WHERE origin.affects_evaluation_total = 1
      ) WHERE rank = 1
      UNION ALL
      SELECT NULL, evaluation_criterion_id, reference_at, origin_ledger_entry_id FROM (
        SELECT evaluation_criterion_id, reference_at, origin_ledger_entry_id,
          row_number() OVER (
            PARTITION BY evaluation_criterion_id ORDER BY reference_at, origin_ledger_entry_id
          ) AS rank
        FROM ledger_follow_up
        WHERE affects_evaluation_total = 1
          AND (reference_at, origin_ledger_entry_id) >= (${earliest.at}, ${earliest.id})
          AND (reference_at, origin_ledger_entry_id) < (${trigger.at}, ${trigger.id})
      ) WHERE rank = 1`;
    const rows = await this.db
      .select({
        readCriterionId: sql<string | null>`dependencies.read_id`,
        distributedCriterionId: sql<string>`dependencies.distributed_id`,
        at: sql<number>`dependencies.at`,
        id: sql<string>`dependencies.id`,
      })
      .from(sql`(${dependencies}) AS dependencies`);
    return rows.map(({ readCriterionId, distributedCriterionId, at, id }) => ({
      originPosition: { at, id },
      readCriterionId,
      distributedCriterionId,
    }));
  }

  async saveClosure(triggerId: string, closure: readonly ClosureAxis[]): Promise<void> {
    await this.db
      .update(correctionTrigger)
      .set({ closure: [...closure] })
      .where(eq(correctionTrigger.id, triggerId));
  }

  async findSweepCandidate({
    triggerId,
    cursor,
    until,
    closure,
    receipt,
  }: Parameters<
    CorrectionTriggerRepository["findSweepCandidate"]
  >[0]): Promise<SweepCandidate | null> {
    // 掃き出しを始める前は、どの元取引より前の位置をカーソルにする。
    const after = cursor ?? { at: -1, id: "" };
    const axes = JSON.stringify(closure.map(({ evaluationCriterionId }) => evaluationCriterionId));
    const inRange = (at: SQL, id: SQL) =>
      sql`${at} >= ${after.at} AND (${at}, ${id}) > (${after.at}, ${after.id}) AND (${at}, ${id}) <= (${until.at}, ${until.id})`;
    // 契機の行のうち、計算元の額を変えた行（差額が0でなく、累計評価額へ反映する行）。
    const changesWeights = sql`row.correction_trigger_id = ${triggerId} AND row.affects_evaluation_total = 1 AND row.delta_amount <> '0'`;
    const candidates = sql`
      SELECT 1 AS waits, at, id FROM (
        SELECT reference_at AS at, origin_ledger_entry_id AS id FROM ledger_follow_up
        WHERE ${inRange(sql`reference_at`, sql`origin_ledger_entry_id`)}
        ORDER BY reference_at, origin_ledger_entry_id LIMIT 1
      )
      UNION ALL
      SELECT 0, first ->> 0, first ->> 1 FROM (
        SELECT (
          SELECT json_array(axis.reference_at, axis.origin_ledger_entry_id) FROM ledger_origin_axis AS axis
          WHERE axis.evaluation_criterion_id = axes.value AND axis.kind = 'WEIGHT'
            AND ${inRange(sql`axis.reference_at`, sql`axis.origin_ledger_entry_id`)}
          ORDER BY axis.reference_at, axis.origin_ledger_entry_id LIMIT 1
        ) AS first
        FROM json_each(${axes}) AS axes
        WHERE EXISTS (
          SELECT 1 FROM point_ledger_entry AS row
          JOIN point_ledger_entry AS row_origin ON row_origin.id = row.origin_ledger_entry_id
          WHERE ${changesWeights} AND row.evaluation_criterion_id = axes.value
            AND (row_origin.created_at, row_origin.id) <= (${after.at}, ${after.id})
        )
      ) WHERE first IS NOT NULL
      UNION ALL
      SELECT 0, first ->> 0, first ->> 1 FROM (
        SELECT (
          SELECT json_array(axis.reference_at, axis.origin_ledger_entry_id) FROM ledger_origin_axis AS axis
          JOIN point_ledger_entry AS grouped ON grouped.id = axis.origin_ledger_entry_id
          JOIN point_ledger_entry AS source ON source.id = grouped.substitution_source_ledger_entry_id
          WHERE axis.evaluation_criterion_id = axes.value AND axis.kind = 'SUBSTITUTION_SOURCE'
            AND ${inRange(sql`axis.reference_at`, sql`axis.origin_ledger_entry_id`)}
            AND (source.created_at, source.id) <= (${after.at}, ${after.id})
            AND EXISTS (
              SELECT 1 FROM point_ledger_entry AS row
              WHERE row.origin_ledger_entry_id = source.id AND ${changesWeights}
            )
          ORDER BY axis.reference_at, axis.origin_ledger_entry_id LIMIT 1
        ) AS first
        FROM json_each(${axes}) AS axes
      ) WHERE first IS NOT NULL`;
    const candidatesQuery = this.db
      .select({
        waits: sql<number>`candidates.waits`,
        at: sql<number>`candidates.at`,
        id: sql<string>`candidates.id`,
      })
      .from(sql`(${candidates}) AS candidates`);
    // D1は複合SELECTの項の数を少なく制限するため、受領の候補は1行の列にして同じbatchで読む。
    const rows =
      receipt === null
        ? await candidatesQuery
        : await this.db
            .batch([candidatesQuery, receiptCandidatesQuery(this.db, receipt, inRange)])
            .then(([common, [receiptRow]]) => [
              ...common,
              ...Object.values(receiptRow!).flatMap((first) => {
                if (first === null) return [];
                const [at, id] = JSON.parse(first) as [number, string];
                return [{ waits: 0, at, id }];
              }),
            ]);
    // 位置が最も前の候補とし、同じ位置なら初回の分配を待つ候補を先にする。
    const [next] = rows.toSorted(
      (left, right) => comparePositions(left, right) || Number(right.waits) - Number(left.waits),
    );
    return next === undefined
      ? null
      : { position: { at: next.at, id: next.id }, waits: next.waits === 1 };
  }

  async findCorrectedOrigin(
    originLedgerEntryId: string,
    trigger: LedgerPosition,
  ): Promise<CorrectedOrigin> {
    const origin = alias(pointLedgerEntry, "origin");
    const sourceEntry = alias(pointLedgerEntry, "source_entry");
    const version = monthlyEvaluationSettingVersion;
    const contribution = alias(pointLedgerEntry, "contribution");
    const contributionTarget = alias(pointLedgerEntry, "contribution_target");
    const contributionTrigger = alias(correctionTrigger, "contribution_trigger");
    const [origins, rows, monthVersions, contributionRows] = await this.db.batch([
      this.db
        .select({
          entryType: origin.entryType,
          referenceAt: origin.createdAt,
          affectsEvaluationTotal: origin.affectsEvaluationTotal,
          evaluationCriterionId: origin.evaluationCriterionId,
          evaluationMonth: origin.evaluationMonth,
          mode: evaluationCriterionVersion.autoDistributionMode,
          minimumUnit: evaluationCriterionVersion.minimumUnit,
          substitutionSourceLedgerEntryId: origin.substitutionSourceLedgerEntryId,
          // D1のbatchは列名で行を返すため、元取引の軸と同じ列名にならないよう別名にする。
          substitutionSourceCriterionId: sql<
            string | null
          >`${sourceEntry.evaluationCriterionId}`.as("substitution_source_criterion_id"),
        })
        .from(origin)
        .innerJoin(
          evaluationCriterionVersion,
          eq(
            evaluationCriterionVersion.id,
            effectiveCriterionVersionIdQuery(
              this.db,
              origin.evaluationCriterionId,
              origin.createdAt,
            ),
          ),
        )
        .leftJoin(sourceEntry, eq(sourceEntry.id, origin.substitutionSourceLedgerEntryId))
        .where(eq(origin.id, originLedgerEntryId)),
      this.db
        .select({
          id: pointLedgerEntry.id,
          entryType: pointLedgerEntry.entryType,
          correctionTriggerId: pointLedgerEntry.correctionTriggerId,
          targetLedgerEntryId: pointLedgerEntry.targetLedgerEntryId,
          previousLedgerEntryId: pointLedgerEntry.previousLedgerEntryId,
          parentLedgerEntryId: pointLedgerEntry.parentLedgerEntryId,
          substitutionSourceLedgerEntryId: pointLedgerEntry.substitutionSourceLedgerEntryId,
          recipientKey: pointLedgerEntry.recipientKey,
          userId: pointLedgerEntry.userId,
          receivedAt: pointLedgerEntry.receivedAt,
          deltaAmount: pointLedgerEntry.deltaAmount,
          affectsEvaluationTotal: pointLedgerEntry.affectsEvaluationTotal,
          evaluationMonth: pointLedgerEntry.evaluationMonth,
        })
        .from(pointLedgerEntry)
        .where(eq(pointLedgerEntry.originLedgerEntryId, originLedgerEntryId)),
      // 元取引の付与先の軸・対象月の、契機の基準時刻までに適用を始めたバージョン。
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
        .from(origin)
        .innerJoin(
          version,
          and(
            eq(version.targetEvaluationCriterionId, origin.evaluationCriterionId),
            eq(version.evaluationMonth, origin.evaluationMonth),
          ),
        )
        .where(and(eq(origin.id, originLedgerEntryId), lte(version.effectiveAt, trigger.at)))
        .orderBy(asc(version.effectiveAt)),
      // 代用評価の組の元評価から、各受取先が受けた今の額を、契機の文脈の帰属ごとに合計する。
      // 重みと同じく、契機の位置が今の契機より後の訂正の行は数えない。
      this.db
        .select({
          ledgerEntryId: sourceEntry.id,
          createdAt: sourceEntry.createdAt,
          recipientKey: identitySql(contributionTarget, trigger.at).as("recipient_identity"),
          amounts: sql<string>`json_group_array(${contribution.deltaAmount})`,
        })
        .from(origin)
        .innerJoin(sourceEntry, eq(sourceEntry.id, origin.substitutionSourceLedgerEntryId))
        .innerJoin(
          contribution,
          and(
            eq(contribution.originLedgerEntryId, sourceEntry.id),
            inArray(contribution.entryType, CONTRIBUTION_ENTRY_TYPES),
          ),
        )
        .innerJoin(contributionTarget, eq(contributionTarget.id, contribution.targetLedgerEntryId))
        .leftJoin(contributionTrigger, eq(contributionTrigger.id, contribution.correctionTriggerId))
        .where(
          and(
            eq(origin.id, originLedgerEntryId),
            sql`(${contribution.isCorrection} = 0 OR (${contributionTrigger.referenceAt}, ${contributionTrigger.id}) <= (${trigger.at}, ${trigger.id}))`,
          ),
        )
        .groupBy(sourceEntry.id, identitySql(contributionTarget, trigger.at)),
    ]);
    const { minimumUnit, substitutionSourceLedgerEntryId, substitutionSourceCriterionId, ...row } =
      origins[0]!;
    return {
      originLedgerEntryId,
      ...row,
      unitTicks: toTicks(minimumUnit),
      // 評価の初回行は対象月を持ち、対象月を持たない譲渡では、譲渡を確定したUTCの年月にする。
      evaluationMonth: row.evaluationMonth ?? new Date(row.referenceAt).toISOString().slice(0, 7),
      rows: rows.map(({ deltaAmount, ...stored }) => ({
        ...stored,
        deltaTicks: toTicks(deltaAmount),
      })),
      monthVersions: monthVersions.map((stored) => ({
        ...stored,
        evaluationMode: stored.evaluationMode as MonthlyEvaluationMode,
      })),
      substitutionSource:
        substitutionSourceLedgerEntryId === null
          ? null
          : {
              ledgerEntryId: substitutionSourceLedgerEntryId,
              evaluationCriterionId: substitutionSourceCriterionId!,
              contributions: sourceEvaluationsOf(contributionRows)[0]?.contributions ?? [],
            },
    };
  }

  async commitCorrection({
    triggerId,
    committedAt,
    entries,
    accountWrites,
    origin: { originLedgerEntryId, referenceAt },
    weightCriterionIds,
    cursor,
  }: OriginCorrectionCommit): Promise<OriginCorrectionCommitOutcome> {
    // 本人が未確定として差額を書く既存の対象。
    const unclaimedTargetIds = entries
      .filter(
        ({ id, targetLedgerEntryId, userId }) => id !== targetLedgerEntryId && userId === undefined,
      )
      .map(({ targetLedgerEntryId }) => targetLedgerEntryId);
    const [first, ...rest] = [
      // 読んだ後に受領された対象があれば、差額が本人へ反映されないため、NOT NULLの違反でbatch全体を取り消す。
      ...(unclaimedTargetIds.length === 0
        ? []
        : [
            this.db
              .update(correctionTrigger)
              .set({ createdAt: sql`NULL` })
              .where(
                and(
                  eq(correctionTrigger.id, triggerId),
                  sql`EXISTS (SELECT 1 FROM json_each(${JSON.stringify(unclaimedTargetIds)}) AS targets JOIN ${pointLedgerEntry} ON ${pointLedgerEntry.id} = targets.value WHERE ${pointLedgerEntry.receivedAt} IS NOT NULL)`,
                ),
              ),
          ]),
      ...pointLedgerCommitQueries(this.db, { now: committedAt, entries, accountWrites }),
      // 既存の結果の訂正は、契機を作った操作ごとに1件へまとめるため、契機の冪等性の結果のIDに`:CORRECTION`を付けて確定元にする。
      // 同じ操作の新しい結果の通知とは、確定元を分ける。
      ...pointResultNotificationQueries(this.db, {
        sourceId: sql`(SELECT ${correctionTrigger.idempotencyResultId} || ':CORRECTION' FROM ${correctionTrigger} WHERE ${correctionTrigger.id} = ${triggerId})`,
        operation: "CORRECTION",
        at: committedAt,
        deltas: pointResultDeltasOf(entries),
      }),
      ...recordOriginAxesQueries(this.db, {
        originLedgerEntryId,
        referenceAt,
        kind: "WEIGHT",
        evaluationCriterionIds: weightCriterionIds,
      }),
      ...(cursor === null
        ? []
        : [
            this.db
              .update(correctionTrigger)
              .set({ sweepReferenceAt: cursor.at, sweepOriginLedgerEntryId: cursor.id })
              .where(eq(correctionTrigger.id, triggerId)),
          ]),
    ];
    try {
      await this.db.batch([first!, ...rest]);
      return "COMMITTED";
    } catch (error) {
      if (isPointAccountConflict(error)) return "ACCOUNT_CONFLICT";
      if (isNotNullViolation(error, "correction_trigger.created_at")) return "TARGET_CLAIMED";
      if (isUniqueViolation(error)) return "DUPLICATE_ROWS";
      throw error;
    }
  }
}

// --------------------------------------------------

/**
 * 契機`triggerId`のほかに段階1が未完了で、閉包が未計算か代用元の軸`sourceEvaluationCriterionId`を含む契機の条件。
 * 新しい代用評価の組の位置は、確定の時点のどの契機よりも後になり、どの契機の掃き出しも組を直さないため、位置を問わずに待つ。
 * 段階1を終えるまで段階2を始めないため、未完了の契機の部分索引で引ける。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 */
function sourceChangingCondition(
  other: Record<"id" | "completedAt" | "correctionsCompletedAt" | "closure", AnySQLiteColumn>,
  triggerId: SQLWrapper | string,
  sourceEvaluationCriterionId: SQLWrapper | string,
): SQL | undefined {
  return and(
    ne(other.id, triggerId),
    isNull(other.completedAt),
    isNull(other.correctionsCompletedAt),
    sql`(${other.closure} IS NULL OR EXISTS (SELECT 1 FROM json_each(${other.closure}) WHERE value ->> '$.evaluationCriterionId' = ${sourceEvaluationCriterionId}))`,
  );
}

/**
 * 受領の契機の掃き出しで足す候補を、種類ごとに位置（カーソルより後で`until`以前）が最も前の元取引の`[at, id]`のJSON配列（なければ`NULL`）にして、1行で読む問い合わせ。
 * (a) 受領した対象の元取引と、(c) その元取引を元評価にする代用評価の組は、索引`(receipt_representative_ledger_entry_id)`で受領した対象から引く。
 * (a′) 受領した対象の受取先キーを持つ未受領の対象は、部分索引`(recipient_key) WHERE 未受領の初回行`で引く。
 * (b) 種の軸を種の位置より後に重みとして読んだ元取引は、索引`(evaluation_criterion_id, reference_at, origin_ledger_entry_id)`で引く。
 * (b)は、種の位置より後に重みとして読んだ元取引を全部候補にする。
 * 同じ受取先キーの対象が受領した分と受領していない分に分かれると、重みが本人と宛先に分かれて、受取の対象も不成立の行もない元取引の結果が変わり得るため、それ以上は絞らない。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 */
function receiptCandidatesQuery(
  db: DrizzleD1Database,
  { receiptLedgerEntryId, seeds }: Pick<ReceiptTriggerState, "receiptLedgerEntryId" | "seeds">,
  inRange: (at: SQL, id: SQL) => SQL,
) {
  const claimed = sql`claimed.receipt_representative_ledger_entry_id = ${receiptLedgerEntryId}`;
  const firstOf = (select: SQL) =>
    sql<string | null>`(SELECT json_array(at, id) FROM (${select} ORDER BY at, id LIMIT 1))`;
  return db
    .select({
      claimedOrigin: firstOf(sql`
      SELECT origin.created_at AS at, origin.id AS id FROM point_ledger_entry AS claimed
      JOIN point_ledger_entry AS origin ON origin.id = claimed.origin_ledger_entry_id
      WHERE ${claimed} AND ${inRange(sql`origin.created_at`, sql`origin.id`)}`).as(
        "claimed_origin",
      ),
      unclaimedOrigin: firstOf(sql`
      SELECT origin.created_at AS at, origin.id AS id FROM point_ledger_entry AS claimed
      JOIN point_ledger_entry AS unclaimed ON unclaimed.recipient_key = claimed.recipient_key
        AND unclaimed.received_at IS NULL AND unclaimed.recipient_key IS NOT NULL
        AND unclaimed.id = unclaimed.target_ledger_entry_id
      JOIN point_ledger_entry AS origin ON origin.id = unclaimed.origin_ledger_entry_id
      WHERE ${claimed} AND ${inRange(sql`origin.created_at`, sql`origin.id`)}`).as(
        "unclaimed_origin",
      ),
      seedReader: firstOf(sql`
      SELECT axis.reference_at AS at, axis.origin_ledger_entry_id AS id FROM json_each(${JSON.stringify(seeds)}) AS seed
      JOIN ledger_origin_axis AS axis
        ON axis.evaluation_criterion_id = seed.value ->> '$.evaluationCriterionId' AND axis.kind = 'WEIGHT'
        AND (axis.reference_at, axis.origin_ledger_entry_id) > (seed.value ->> '$.from.at', seed.value ->> '$.from.id')
      WHERE ${inRange(sql`axis.reference_at`, sql`axis.origin_ledger_entry_id`)}`).as(
        "seed_reader",
      ),
      substitutionGroup: firstOf(sql`
      SELECT grouped.created_at AS at, grouped.id AS id FROM point_ledger_entry AS claimed
      JOIN point_ledger_entry AS grouped ON grouped.substitution_source_ledger_entry_id = claimed.origin_ledger_entry_id
        AND grouped.id = grouped.origin_ledger_entry_id
      WHERE ${claimed} AND ${inRange(sql`grouped.created_at`, sql`grouped.id`)}`).as(
        "substitution_group",
      ),
    })
    .from(sql`(SELECT 0) AS receipt`);
}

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
