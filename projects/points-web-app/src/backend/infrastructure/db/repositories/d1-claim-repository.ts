import BigNumber from "bignumber.js";
import { and, gte, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import type { ClaimMonthVersion, ClaimRecipients } from "../../../domain/claims/claim";
import type { IdempotencyResult } from "../../../domain/idempotency/idempotency-result";
import {
  pointResultDeltasOf,
  pointResultOperationOf,
} from "../../../domain/notifications/notification";
import { parseAmount } from "../../../domain/money/amount";
import { accountKeyOf } from "../../../domain/points/point-account-plan";
import type { LedgerEntryType } from "../../../domain/points/point-ledger-entry";
import type {
  ClaimCommit,
  ClaimCommitOutcome,
  ClaimRepository,
  ClaimSnapshot,
} from "../../../usecases/ports/claim-repository";
import { isNotNullViolation } from "../d1-errors";
import { correctionTrigger } from "../schema/correction-trigger";
import { isOriginInitialEntry, pointAccount, pointLedgerEntry } from "../schema/point-ledger";
import { saveIdempotencyResultQueries } from "./d1-idempotency-result-repository";
import { isOriginPositionInverted } from "./d1-ledger-position-queries";
import { pointResultNotificationQueries } from "./d1-notification-queries";
import { isPointAccountConflict, pointLedgerCommitQueries } from "./d1-point-ledger-queries";

/**
 * D1の`point_ledger_entry`を受領の対象とする`ClaimRepository`。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#受領の処理順と確定
 * @see ../../../http/routes/claim-routes.worker.test.ts
 */
export class D1ClaimRepository implements ClaimRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async findClaimSnapshot(userId: string, recipients: ClaimRecipients): Promise<ClaimSnapshot> {
    const [targetRows, accountRows, [latest]] = await this.db.batch([
      this.db
        .select({
          id: sql<string>`claimable.id`,
          entryType: sql<string>`claimable.entry_type`,
          evaluationCriterionId: sql<string>`claimable.evaluation_criterion_id`,
          evaluationCriterionName: sql<string>`claimable.evaluation_criterion_name`,
          evaluationMonth: sql<string>`claimable.evaluation_month`,
          createdAt: sql<number>`claimable.created_at`,
          version: sql<number>`claimable.version`,
          affectsEvaluationTotal: sql<number>`claimable.affects_evaluation_total`,
          originAt: sql<number>`claimable.origin_at`,
          originId: sql<string>`claimable.origin_id`,
          substitutionSourceCriterionId: sql<
            string | null
          >`claimable.substitution_source_criterion_id`,
          amounts: sql<string>`claimable.amounts`,
          lastLedgerEntryId: sql<string>`claimable.last_ledger_entry_id`,
          monthVersions: sql<string | null>`claimable.month_versions`,
        })
        .from(sql`(${claimableTargetsQuery(recipients)}) AS claimable`),
      this.db
        .select({
          evaluationCriterionId: pointAccount.evaluationCriterionId,
          balance: pointAccount.balance,
          evaluationTotal: pointAccount.evaluationTotal,
          version: pointAccount.version,
        })
        .from(pointAccount)
        .where(sql`${pointAccount.userId} = ${userId}`),
      // 元取引の初回行は位置の部分索引を新しい順にたどり、契機は全件から最も後の時刻を求める。
      this.db
        .select({
          at: sql<number>`max(
            coalesce((SELECT created_at FROM point_ledger_entry WHERE id = origin_ledger_entry_id ORDER BY created_at DESC LIMIT 1), 0),
            coalesce((SELECT max(reference_at) FROM correction_trigger), 0)
          )`,
        })
        .from(sql`(SELECT 0) AS latest`),
    ]);
    return {
      targets: targetRows.map((row) => ({
        id: row.id,
        entryType: row.entryType as LedgerEntryType,
        evaluationCriterionId: row.evaluationCriterionId,
        evaluationCriterionName: row.evaluationCriterionName,
        evaluationMonth: row.evaluationMonth,
        createdAt: row.createdAt,
        version: row.version,
        affectsEvaluationTotal: row.affectsEvaluationTotal === 1,
        origin: { at: row.originAt, id: row.originId },
        substitutionSourceCriterionId: row.substitutionSourceCriterionId,
        currentAmount: (JSON.parse(row.amounts) as string[]).reduce(
          (sum, amount) => sum.plus(amount),
          new BigNumber(0),
        ),
        lastLedgerEntryId: row.lastLedgerEntryId,
        monthVersions:
          row.monthVersions === null
            ? []
            : (JSON.parse(row.monthVersions) as [string, string | null, number][]).map(
                ([evaluationMode, sourceEvaluationCriterionId, effectiveAt]) => ({
                  evaluationMode: evaluationMode as ClaimMonthVersion["evaluationMode"],
                  sourceEvaluationCriterionId,
                  effectiveAt,
                }),
              ),
      })),
      accounts: new Map(
        accountRows.map(({ evaluationCriterionId, ...state }) => [
          accountKeyOf(userId, evaluationCriterionId),
          state,
        ]),
      ),
      latestPositionAt: latest!.at,
    };
  }

  async commitClaim({
    userId,
    receivedAt,
    receipt,
    targets,
    accountWrites,
    triggerId,
    seeds,
    result,
  }: ClaimCommit): Promise<ClaimCommitOutcome> {
    const representativeId = targets[0]!.id;
    const claimed = JSON.stringify(
      targets.map(({ id, version, lastLedgerEntryId }) => [id, version, lastLedgerEntryId]),
    );
    const [first, ...rest] = [
      // 受領の時刻以後の位置の元取引か契機が先に確定していれば、NOT NULLの違反でbatch全体を取り消す。
      // 受領の時刻のミリ秒をほかの元取引・契機と重ねず、契機の文脈と受領の前後を時刻だけで決められるようにする。
      this.db
        .update(pointLedgerEntry)
        .set({ createdAt: sql`NULL` })
        .where(
          and(isOriginInitialEntry(pointLedgerEntry), gte(pointLedgerEntry.createdAt, receivedAt)),
        ),
      this.db
        .update(correctionTrigger)
        .set({ referenceAt: sql`NULL` })
        .where(gte(correctionTrigger.referenceAt, receivedAt)),
      // 読んだ後に対象が受領・更新されたか、対象へ行が足されていれば、`version`をNULLにしてbatch全体を取り消す。
      // 共通の情報（照合したAccountsユーザーと通信ID）は、代表の初回行にだけ保存する。
      this.db
        .update(pointLedgerEntry)
        .set({
          receivedAt,
          receiptRepresentativeLedgerEntryId: representativeId,
          receiptLastLedgerEntryId: sql`claimed.last_id`,
          receiptAccountsOrigin: onRepresentative(representativeId, receipt.accountsOrigin),
          receiptAccountsUserId: onRepresentative(representativeId, receipt.accountsUserId),
          receiptRequestId: onRepresentative(representativeId, receipt.requestId),
          version: sql`CASE
            WHEN ${pointLedgerEntry.receivedAt} IS NULL AND ${pointLedgerEntry.version} = claimed.version
              AND NOT EXISTS (SELECT 1 FROM point_ledger_entry AS next WHERE next.previous_ledger_entry_id = claimed.last_id)
            THEN ${pointLedgerEntry.version} + 1
          END`,
        })
        .from(
          sql`(SELECT value ->> 0 AS id, value ->> 1 AS version, value ->> 2 AS last_id FROM json_each(${claimed})) AS claimed`,
        )
        .where(sql`${pointLedgerEntry.id} = claimed.id`),
      this.db
        .update(pointLedgerEntry)
        .set({ userId })
        .where(
          sql`${pointLedgerEntry.targetLedgerEntryId} IN (SELECT value ->> 0 FROM json_each(${claimed}))`,
        ),
      // 契機は冪等性の結果を参照するため、結果を先に入れる。
      ...saveIdempotencyResultQueries(this.db, result),
      this.db.insert(correctionTrigger).values({
        id: triggerId,
        kind: "RECEIPT",
        idempotencyResultId: result.id,
        receiptLedgerEntryId: representativeId,
        seeds: [...seeds],
        referenceAt: receivedAt,
        createdAt: receivedAt,
      }),
      ...pointLedgerCommitQueries(this.db, { now: receivedAt, entries: [], accountWrites }),
      // 受領した対象の現在額を本人へ通知する。
      // 受領の契機による訂正は、この結果のIDに`:CORRECTION`を付けた確定元で別に通知する。
      ...pointResultNotificationQueries(this.db, {
        sourceId: result.id,
        operation: pointResultOperationOf(result.scope.operation),
        at: receivedAt,
        deltas: pointResultDeltasOf(
          targets.map(({ evaluationCriterionId, currentAmount }) => ({
            userId,
            evaluationCriterionId,
            deltaAmount: currentAmount,
          })),
        ),
      }),
    ];
    try {
      await this.db.batch([first, ...rest]);
      return "COMMITTED";
    } catch (error) {
      if (
        isOriginPositionInverted(error) ||
        isNotNullViolation(error, "point_ledger_entry.version") ||
        isPointAccountConflict(error)
      ) {
        return "CONFLICT";
      }
      throw error;
    }
  }

  async saveResult(result: IdempotencyResult): Promise<void> {
    const [first, ...rest] = saveIdempotencyResultQueries(this.db, result);
    await this.db.batch([first, ...rest]);
  }

  async sumTriggerDeltas({
    idempotencyResultId,
    userId,
    since,
  }: {
    idempotencyResultId: string;
    userId: string;
    since: number;
  }): Promise<Map<string, BigNumber>> {
    const rows = await this.db
      .select({
        evaluationCriterionId: pointLedgerEntry.evaluationCriterionId,
        amounts: sql<string>`json_group_array(${pointLedgerEntry.deltaAmount})`,
      })
      .from(pointLedgerEntry)
      .where(
        sql`${pointLedgerEntry.correctionTriggerId} IN (SELECT ${correctionTrigger.id} FROM ${correctionTrigger} WHERE ${correctionTrigger.idempotencyResultId} = ${idempotencyResultId})
          AND ${pointLedgerEntry.userId} = ${userId} AND ${pointLedgerEntry.createdAt} >= ${since}`,
      )
      .groupBy(pointLedgerEntry.evaluationCriterionId);
    return new Map(
      rows.map(({ evaluationCriterionId, amounts }) => [
        evaluationCriterionId,
        (JSON.parse(amounts) as string[]).reduce(
          (sum, amount) => sum.plus(parseAmount(amount)),
          new BigNumber(0),
        ),
      ]),
    );
  }
}

// --------------------------------------------------

/**
 * 代表の初回行にだけ値を入れ、ほかの対象ではNULLにする式。
 */
function onRepresentative(representativeId: string, value: string) {
  return sql`CASE WHEN ${pointLedgerEntry.id} = ${representativeId} THEN ${value} END`;
}

/**
 * 宛先が一致する未受領の対象の初回行と、受領の計画に使う列を、処理の順に選ぶ問い合わせ。
 * 受取先キーは部分索引`(recipient_key) WHERE 未受領の初回行`、URLは補助表で引く。
 * 補助表は受領後も行を残すため、引いた後に未受領の行だけにする。
 * 現在額は対象の全行の増減額の配列、末尾の行は次の行を持たない行とする。
 * 月別設定のバージョンは、元評価（直接評価・代用評価）の付与先の軸・対象月のものだけを、`[方式, 代用元の軸, 適用開始時刻]`の配列で読む。
 */
function claimableTargetsQuery({ recipientKeys, profileUrls }: ClaimRecipients) {
  return sql`
    WITH matched(id) AS (
      SELECT id FROM point_ledger_entry INDEXED BY point_ledger_entry_unclaimed_recipient_idx
      WHERE recipient_key IN (SELECT value FROM json_each(${JSON.stringify(recipientKeys)}))
        AND received_at IS NULL AND recipient_key IS NOT NULL AND id = target_ledger_entry_id
      UNION
      SELECT target_ledger_entry_id FROM ledger_recipient_url
      WHERE normalized_url IN (SELECT value FROM json_each(${JSON.stringify(profileUrls)}))
    )
    SELECT target.id, target.entry_type, target.evaluation_criterion_id,
      criterion.name AS evaluation_criterion_name, target.evaluation_month, target.created_at,
      target.version, target.affects_evaluation_total,
      origin.created_at AS origin_at, origin.id AS origin_id,
      source.evaluation_criterion_id AS substitution_source_criterion_id,
      (SELECT json_group_array(row.delta_amount) FROM point_ledger_entry AS row
        WHERE row.target_ledger_entry_id = target.id) AS amounts,
      (SELECT row.id FROM point_ledger_entry AS row
        WHERE row.target_ledger_entry_id = target.id
          AND NOT EXISTS (SELECT 1 FROM point_ledger_entry AS next WHERE next.previous_ledger_entry_id = row.id)
      ) AS last_ledger_entry_id,
      CASE WHEN target.entry_type IN ('DIRECT_EVALUATION', 'SUBSTITUTION_EVALUATION') THEN (
        SELECT json_group_array(json_array(month_version.evaluation_mode, month_version.source_evaluation_criterion_id, month_version.effective_at))
        FROM monthly_evaluation_setting_version AS month_version
        WHERE month_version.target_evaluation_criterion_id = target.evaluation_criterion_id
          AND month_version.evaluation_month = target.evaluation_month
      ) END AS month_versions
    FROM matched
    JOIN point_ledger_entry AS target ON target.id = matched.id
    JOIN point_ledger_entry AS origin ON origin.id = target.origin_ledger_entry_id
    LEFT JOIN point_ledger_entry AS source ON source.id = origin.substitution_source_ledger_entry_id
    JOIN evaluation_criterion AS criterion ON criterion.id = target.evaluation_criterion_id
    WHERE target.received_at IS NULL
    ORDER BY target.evaluation_month, target.created_at, target.id`;
}
