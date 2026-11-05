import { and, asc, desc, eq, exists, gte, isNull, lte, type SQL, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { alias, type AnySQLiteColumn } from "drizzle-orm/sqlite-core";

import type { CommittedDistributionRow } from "../../../domain/distribution/commit-units";
import { identityAt } from "../../../domain/distribution/attribution";
import type { LedgerPosition } from "../../../domain/distribution/correction-closure";
import { recipientKeyOf } from "../../../domain/distribution/recipient-key";
import { toTicks } from "../../../domain/money/amount-ticks";
import {
  pointResultDeltasOf,
  pointResultOperationOf,
} from "../../../domain/notifications/notification";
import type {
  AccountKey,
  AccountRef,
  AccountState,
} from "../../../domain/points/point-account-plan";
import { isDistributionEntryType } from "../../../domain/points/point-ledger-entry";
import type {
  CriterionWeightSnapshot,
  DistributionCommitOutcome,
  DistributionOrigin,
  DistributionRepository,
  RegisteredDistributorSetting,
} from "../../../usecases/ports/distribution-repository";
import { isUniqueViolation } from "../d1-errors";
import {
  autoDistributionSettingVersion,
  autoDistributionTargetVersion,
} from "../schema/auto-distribution-setting";
import { correctionTrigger } from "../schema/correction-trigger";
import { evaluationCriterionVersion } from "../schema/evaluation-criterion";
import { idempotencyResult } from "../schema/idempotency-result";
import { ledgerFollowUp } from "../schema/ledger-follow-up";
import { pointAccount, pointLedgerEntry } from "../schema/point-ledger";
import { finishLedgerFollowUpQueries } from "./d1-ledger-follow-up-queries";
import { recordOriginAxesQueries } from "./d1-ledger-origin-axis-queries";
import { pointResultNotificationQueries } from "./d1-notification-queries";
import {
  findPointAccountStates,
  isPointAccountConflict,
  pointLedgerCommitQueries,
} from "./d1-point-ledger-queries";

/**
 * D1の`point_ledger_entry`・`point_account`・`ledger_follow_up`と設定のバージョンを読み書きする、分配のエンジンの保存先。
 * 本人・軸の一覧は件数によらず1つのパラメーターで渡すため、JSONの配列を`json_each()`で展開する。
 * 金額は`TEXT`のため、SQLでは合計せず、`group_concat`で返した額をWorkerがticksで足す。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#分配再分配訂正の共通ルール
 * @see ../../../usecases/distribution/advance-distribution.worker.test.ts
 */
export class D1DistributionRepository implements DistributionRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async listFollowUpOrigins({
    idempotencyResultId,
    before,
    limit,
  }: {
    idempotencyResultId?: string;
    before?: LedgerPosition;
    limit: number;
  }): Promise<string[]> {
    const rows = await this.db
      .select({ originLedgerEntryId: ledgerFollowUp.originLedgerEntryId })
      .from(ledgerFollowUp)
      .where(
        and(
          idempotencyResultId === undefined
            ? undefined
            : eq(ledgerFollowUp.idempotencyResultId, idempotencyResultId),
          before === undefined
            ? undefined
            : sql`(${ledgerFollowUp.referenceAt}, ${ledgerFollowUp.originLedgerEntryId}) < (${before.at}, ${before.id})`,
        ),
      )
      .orderBy(asc(ledgerFollowUp.referenceAt), asc(ledgerFollowUp.originLedgerEntryId))
      .limit(limit);
    return rows.map(({ originLedgerEntryId }) => originLedgerEntryId);
  }

  async findOrigin(originLedgerEntryId: string): Promise<DistributionOrigin | null> {
    // 代用評価の組を回をまたいで作る契機は、作り途中の組の元取引を持つ。
    // 未完了の契機の部分索引で引く。
    const rootsPending = this.db
      .select({ id: correctionTrigger.id })
      .from(correctionTrigger)
      .where(
        and(
          isNull(correctionTrigger.completedAt),
          eq(correctionTrigger.pendingGroupOriginLedgerEntryId, ledgerFollowUp.originLedgerEntryId),
        ),
      );
    const [followUps, rows] = await this.db.batch([
      this.db
        .select({
          referenceAt: ledgerFollowUp.referenceAt,
          idempotencyResultId: ledgerFollowUp.idempotencyResultId,
          operation: idempotencyResult.operation,
          affectsEvaluationTotal: ledgerFollowUp.affectsEvaluationTotal,
          evaluationCriterionId: ledgerFollowUp.evaluationCriterionId,
          mode: evaluationCriterionVersion.autoDistributionMode,
          minimumUnit: evaluationCriterionVersion.minimumUnit,
          rootsPending: exists(rootsPending).mapWith(Boolean),
        })
        .from(ledgerFollowUp)
        // 続きが残る間は、冪等性の結果を期限で消さない。
        .innerJoin(idempotencyResult, eq(idempotencyResult.id, ledgerFollowUp.idempotencyResultId))
        .innerJoin(
          evaluationCriterionVersion,
          eq(
            evaluationCriterionVersion.id,
            this.effectiveCriterionVersionId(
              ledgerFollowUp.evaluationCriterionId,
              ledgerFollowUp.referenceAt,
            ),
          ),
        )
        .where(eq(ledgerFollowUp.originLedgerEntryId, originLedgerEntryId)),
      this.db
        .select({
          id: pointLedgerEntry.id,
          entryType: pointLedgerEntry.entryType,
          isCorrection: pointLedgerEntry.isCorrection,
          parentLedgerEntryId: pointLedgerEntry.parentLedgerEntryId,
          recipientKey: pointLedgerEntry.recipientKey,
          userId: pointLedgerEntry.userId,
          receivedAt: pointLedgerEntry.receivedAt,
          deltaAmount: pointLedgerEntry.deltaAmount,
          evaluationMonth: pointLedgerEntry.evaluationMonth,
        })
        .from(pointLedgerEntry)
        .where(eq(pointLedgerEntry.originLedgerEntryId, originLedgerEntryId)),
    ]);
    const [followUp] = followUps;
    if (followUp === undefined) return null;
    const { minimumUnit, ...settings } = followUp;
    const originRow = rows.find((row) => row.id === originLedgerEntryId)!;
    // 譲渡は引き落としの行を元取引とし、受取人への加算の行から分配する。
    // 評価は、元取引の行と同じ種別の訂正でない行（代用評価の組では受取先ごとの根）から分配する。
    const rootType =
      originRow.entryType === "TRANSFER_DEBIT" ? "TRANSFER_CREDIT" : originRow.entryType;
    const committedRows = rows.flatMap(
      ({ entryType, isCorrection, ...row }): CommittedDistributionRow[] =>
        isDistributionEntryType(entryType) && !isCorrection
          ? [
              {
                id: row.id,
                parentLedgerEntryId: row.parentLedgerEntryId!,
                entryType,
                recipientKey: row.recipientKey!,
                deltaTicks: toTicks(row.deltaAmount),
              },
            ]
          : [],
    );
    return {
      originLedgerEntryId,
      ...settings,
      unitTicks: toTicks(minimumUnit),
      // 評価の初回行は対象月を持ち、対象月を持たない譲渡では、譲渡を確定したUTCの年月にする。
      evaluationMonth:
        originRow.evaluationMonth ?? new Date(settings.referenceAt).toISOString().slice(0, 7),
      roots: rows
        .filter((row) => row.entryType === rootType && !row.isCorrection)
        .map((row) => ({
          ledgerEntryId: row.id,
          // 根の帰属は元取引の位置の文脈で決め、それより後に受領した根は宛先のまま分配する。
          recipientKey: identityAt(
            { ...row, recipientKey: row.recipientKey! },
            settings.referenceAt,
          ),
          receivedTicks: toTicks(row.deltaAmount),
        })),
      committedRows,
    };
  }

  async listDistributorSettings(
    userIds: readonly string[],
    referenceAt: number,
  ): Promise<Map<string, RegisteredDistributorSetting>> {
    // 入力の本人ごとに、索引`(user_id, effective_at)`で基準時刻以下の最新の1件だけを探す。
    const effective = alias(autoDistributionSettingVersion, "effective");
    const effectiveVersionId = this.db
      .select({ id: effective.id })
      .from(effective)
      .where(and(eq(effective.userId, sql`ids.value`), lte(effective.effectiveAt, referenceAt)))
      .orderBy(desc(effective.effectiveAt))
      .limit(1);
    const rows = await this.db
      .select({
        userId: autoDistributionSettingVersion.userId,
        distributionBasis: autoDistributionSettingVersion.distributionBasis,
        distributionValue: autoDistributionSettingVersion.distributionValue,
        pointPackageId: autoDistributionTargetVersion.pointPackageId,
        weight: autoDistributionTargetVersion.weight,
      })
      .from(sql`json_each(${JSON.stringify(userIds)}) AS ids`)
      .innerJoin(
        autoDistributionSettingVersion,
        eq(autoDistributionSettingVersion.id, effectiveVersionId),
      )
      .innerJoin(
        autoDistributionTargetVersion,
        eq(
          autoDistributionTargetVersion.autoDistributionSettingVersionId,
          autoDistributionSettingVersion.id,
        ),
      )
      .where(sql`${autoDistributionSettingVersion.enabled} = 1`);
    const settings = new Map<string, RegisteredDistributorSetting>();
    for (const { userId, distributionBasis, distributionValue, pointPackageId, weight } of rows) {
      // 有効なバージョンは、決め方と値を必ず持つ。
      const setting = settings.get(userId) ?? {
        distributionBasis: distributionBasis!,
        distributionValueTicks: toTicks(distributionValue!),
        targets: [],
      };
      setting.targets.push({ pointPackageId, weight });
      settings.set(userId, setting);
    }
    return settings;
  }

  async findCriterionWeights(
    {
      originLedgerEntryId,
      referenceAt,
    }: Pick<DistributionOrigin, "originLedgerEntryId" | "referenceAt">,
    evaluationCriterionIds: readonly string[],
    context: LedgerPosition,
  ): Promise<CriterionWeightSnapshot> {
    const criterionIds = JSON.stringify(evaluationCriterionIds);
    const isCalculationCriterion = (column: AnySQLiteColumn): SQL =>
      sql`${column} IN (SELECT value FROM json_each(${criterionIds}))`;
    const entry = alias(pointLedgerEntry, "entry");
    const origin = alias(pointLedgerEntry, "origin");
    const target = alias(pointLedgerEntry, "target");
    // 行の元取引の位置と、今回の元取引の位置。
    const positionOfEntry = sql`(${origin.createdAt}, ${origin.id})`;
    const currentPosition = sql`(${referenceAt}, ${originLedgerEntryId})`;
    // 訂正の行の契機の位置が、文脈の位置より後か。
    // 訂正でない行は契機を持たず、比べた結果がNULLになるため、訂正の行かも合わせて見る。
    const isLaterCorrection = sql`${entry.isCorrection} = 1 AND (${correctionTrigger.referenceAt}, ${correctionTrigger.id}) > (${context.at}, ${context.id})`;
    const amounts = sql<string>`group_concat(${entry.deltaAmount})`;
    // 部分索引を使えるよう、索引の条件と同じ式を値の埋め込みで書く。
    const affectsEvaluationTotal = (column: AnySQLiteColumn): SQL => sql`${column} = 1`;
    const [
      statuses,
      waits,
      earlierTriggers,
      userTotals,
      unclaimedTotals,
      laterEntries,
      lateReceivedEntries,
    ] = await this.db.batch([
      this.db
        .select({
          evaluationCriterionId: evaluationCriterionVersion.evaluationCriterionId,
          status: evaluationCriterionVersion.status,
        })
        .from(sql`json_each(${criterionIds}) AS ids`)
        .innerJoin(
          evaluationCriterionVersion,
          eq(
            evaluationCriterionVersion.id,
            this.effectiveCriterionVersionId(sql`ids.value`, referenceAt),
          ),
        ),
      // 位置が前で、累計評価額を変える未完了の元取引が配る軸。
      this.db
        .selectDistinct({ evaluationCriterionId: ledgerFollowUp.evaluationCriterionId })
        .from(ledgerFollowUp)
        .where(
          and(
            isCalculationCriterion(ledgerFollowUp.evaluationCriterionId),
            affectsEvaluationTotal(ledgerFollowUp.affectsEvaluationTotal),
            sql`(${ledgerFollowUp.referenceAt}, ${ledgerFollowUp.originLedgerEntryId}) < ${currentPosition}`,
          ),
        ),
      // 位置が前で段階1が未完了の契機の閉包。
      // 段階1を終えるまで段階2を始めないため、未完了の契機の部分索引で引ける。
      this.db
        .select({ closure: correctionTrigger.closure })
        .from(correctionTrigger)
        .where(
          and(
            isNull(correctionTrigger.completedAt),
            isNull(correctionTrigger.correctionsCompletedAt),
            sql`(${correctionTrigger.referenceAt}, ${correctionTrigger.id}) < ${currentPosition}`,
          ),
        ),
      // 受領済みの本人の累計評価額。
      this.db
        .select({
          evaluationCriterionId: pointAccount.evaluationCriterionId,
          userId: pointAccount.userId,
          evaluationTotal: pointAccount.evaluationTotal,
        })
        .from(pointAccount)
        .where(isCalculationCriterion(pointAccount.evaluationCriterionId)),
      // 本人が未確定の宛先の行の合計。
      // 統計のないD1は`(user_id, created_at)`の索引で全部の軸の行を読むため、この条件の部分索引を指定する。
      // drizzleは索引の指定を書けないため`from`を文で書き、選ぶ列も文にする。
      this.db
        .select({
          evaluationCriterionId: sql<string>`${entry.evaluationCriterionId}`,
          recipientKey: sql<string | null>`${entry.recipientKey}`,
          amounts,
        })
        .from(
          sql`${pointLedgerEntry} AS ${entry} INDEXED BY point_ledger_entry_unclaimed_evaluation_recipient_idx`,
        )
        .where(
          and(
            isCalculationCriterion(entry.evaluationCriterionId),
            sql`${entry.userId} IS NULL`,
            affectsEvaluationTotal(entry.affectsEvaluationTotal),
          ),
        )
        .groupBy(entry.evaluationCriterionId, entry.recipientKey),
      // 元取引の位置が今回と同じか後の行（今回の元取引の行を含む）と、契機の位置が文脈より後の訂正の行。
      // 行の確定日時は元取引の確定日時以上、訂正の行の確定日時は契機の基準時刻以上で、文脈は元取引の位置以後のため、基準時刻以降の行から探す。
      this.db
        .select({
          evaluationCriterionId: entry.evaluationCriterionId,
          userId: entry.userId,
          recipientKey: entry.recipientKey,
          amounts,
        })
        .from(entry)
        .innerJoin(origin, eq(origin.id, entry.originLedgerEntryId))
        .leftJoin(correctionTrigger, eq(correctionTrigger.id, entry.correctionTriggerId))
        .where(
          and(
            isCalculationCriterion(entry.evaluationCriterionId),
            affectsEvaluationTotal(entry.affectsEvaluationTotal),
            gte(entry.createdAt, referenceAt),
            sql`(${positionOfEntry} >= ${currentPosition} OR ${isLaterCorrection})`,
          ),
        )
        .groupBy(entry.evaluationCriterionId, entry.userId, entry.recipientKey),
      // 元取引の位置が前で、対象の宛先を文脈の時刻より後に本人が受領した行のうち、重みに数える行。
      this.db
        .select({
          evaluationCriterionId: entry.evaluationCriterionId,
          userId: entry.userId,
          recipientKey: entry.recipientKey,
          amounts,
        })
        .from(target)
        .innerJoin(entry, eq(entry.targetLedgerEntryId, target.id))
        .innerJoin(origin, eq(origin.id, entry.originLedgerEntryId))
        .leftJoin(correctionTrigger, eq(correctionTrigger.id, entry.correctionTriggerId))
        .where(
          and(
            isCalculationCriterion(target.evaluationCriterionId),
            sql`${target.receivedAt} > ${context.at}`,
            sql`${target.recipientKey} NOT LIKE 'USER:%'`,
            affectsEvaluationTotal(target.affectsEvaluationTotal),
            affectsEvaluationTotal(entry.affectsEvaluationTotal),
            sql`${positionOfEntry} < ${currentPosition}`,
            sql`NOT (${isLaterCorrection})`,
          ),
        )
        .groupBy(entry.evaluationCriterionId, entry.userId, entry.recipientKey),
    ]);

    const activeCriterionIds = new Set(
      statuses
        .filter(({ status }) => status === "ACTIVE")
        .map(({ evaluationCriterionId }) => evaluationCriterionId),
    );
    const weights = new Map([...activeCriterionIds].map((id) => [id, new Map<string, bigint>()]));
    const add = (evaluationCriterionId: string, recipientKey: string, ticks: bigint) => {
      const criterionWeights = weights.get(evaluationCriterionId);
      criterionWeights?.set(recipientKey, (criterionWeights.get(recipientKey) ?? 0n) + ticks);
    };
    for (const { evaluationCriterionId, userId, evaluationTotal } of userTotals) {
      add(evaluationCriterionId, userKeyOf(userId), toTicks(evaluationTotal));
    }
    for (const row of unclaimedTotals) {
      add(row.evaluationCriterionId, row.recipientKey!, sumOfAmounts(row.amounts));
    }
    // 今の帰属で数えた分を引く。
    for (const row of laterEntries) {
      const recipientKey = row.userId === null ? row.recipientKey! : userKeyOf(row.userId);
      add(row.evaluationCriterionId, recipientKey, -sumOfAmounts(row.amounts));
    }
    // 帰属を文脈の位置で決め、文脈より後に受領した分は、受領した本人から受領前の宛先へ移す。
    // 契機の位置が文脈より後の訂正の行は、上で本人から引いたため移さない。
    for (const row of lateReceivedEntries) {
      const ticks = sumOfAmounts(row.amounts);
      add(row.evaluationCriterionId, userKeyOf(row.userId!), -ticks);
      add(row.evaluationCriterionId, row.recipientKey!, ticks);
    }
    // 閉包が未計算の契機は、どの軸も変え得るため、全部の軸を待たせる。
    const waitingCriterionIds = earlierTriggers.some(({ closure }) => closure === null)
      ? new Set(evaluationCriterionIds)
      : new Set([
          ...waits.map(({ evaluationCriterionId }) => evaluationCriterionId),
          ...earlierTriggers.flatMap(({ closure }) =>
            closure!.map(({ evaluationCriterionId }) => evaluationCriterionId),
          ),
        ]);
    return {
      weights,
      waitingCriterionIds: [...activeCriterionIds].filter((id) => waitingCriterionIds.has(id)),
    };
  }

  findAccountStates(refs: readonly AccountRef[]): Promise<Map<AccountKey, AccountState>> {
    return findPointAccountStates(this.db, refs);
  }

  async commit({
    committedAt,
    entries,
    accountWrites,
    origin: { originLedgerEntryId, referenceAt, idempotencyResultId, operation },
    weightCriterionIds,
    completion,
  }: Parameters<DistributionRepository["commit"]>[0]): Promise<DistributionCommitOutcome> {
    const [first, ...rest] = [
      ...pointLedgerCommitQueries(this.db, { now: committedAt, entries, accountWrites }),
      // Cronと再送で続けた回も、要求と同じ冪等性の結果を確定元にして同じ通知へ額を足す。
      ...pointResultNotificationQueries(this.db, {
        sourceId: idempotencyResultId,
        operation: pointResultOperationOf(operation),
        at: committedAt,
        deltas: pointResultDeltasOf(entries),
      }),
      ...recordOriginAxesQueries(this.db, {
        originLedgerEntryId,
        referenceAt,
        kind: "WEIGHT",
        evaluationCriterionIds: weightCriterionIds,
      }),
      ...(completion === null
        ? []
        : finishLedgerFollowUpQueries(this.db, {
            originLedgerEntryId,
            idempotencyResultId: completion.idempotencyResultId,
            completedAt: committedAt,
          })),
    ];
    try {
      await this.db.batch([first!, ...rest]);
      return "COMMITTED";
    } catch (error) {
      if (isPointAccountConflict(error)) return "ACCOUNT_CONFLICT";
      if (isUniqueViolation(error)) return "DUPLICATE_ROWS";
      throw error;
    }
  }

  // --------------------------------------------------

  /**
   * 評価軸ごとに、基準時刻以下の最新のバージョンのIDを返す副問い合わせ。
   */
  private effectiveCriterionVersionId(
    evaluationCriterionId: AnySQLiteColumn | SQL,
    referenceAt: AnySQLiteColumn | number,
  ) {
    return effectiveCriterionVersionIdQuery(this.db, evaluationCriterionId, referenceAt);
  }
}

/**
 * 評価軸ごとに、索引`(evaluation_criterion_id, effective_at)`で基準時刻以下の最新のバージョンのIDを返す副問い合わせ。
 * 分配と訂正の元取引の、基準時刻の配る軸の分配方式・最小単位を読むために使う。
 */
export function effectiveCriterionVersionIdQuery(
  db: DrizzleD1Database,
  evaluationCriterionId: AnySQLiteColumn | SQL,
  referenceAt: AnySQLiteColumn | number,
) {
  const effective = alias(evaluationCriterionVersion, "effective");
  return db
    .select({ id: effective.id })
    .from(effective)
    .where(
      and(
        eq(effective.evaluationCriterionId, evaluationCriterionId),
        lte(effective.effectiveAt, referenceAt),
      ),
    )
    .orderBy(desc(effective.effectiveAt))
    .limit(1);
}

// --------------------------------------------------

/**
 * 本人の受取先キーを作る。
 */
function userKeyOf(userId: string): string {
  return recipientKeyOf({ type: "USER", userId });
}

/**
 * `group_concat`でカンマ区切りにした金額を、ticksで合計する。
 */
function sumOfAmounts(amounts: string): bigint {
  return amounts.split(",").reduce((sum, amount) => sum + toTicks(amount), 0n);
}
