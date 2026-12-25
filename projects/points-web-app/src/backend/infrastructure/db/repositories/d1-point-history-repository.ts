import { and, asc, desc, eq, exists, inArray, isNotNull, ne, or, type SQL, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { alias } from "drizzle-orm/sqlite-core";

import {
  entryTypesOfKind,
  HISTORY_KIND_OF_ENTRY_TYPE,
  type LedgerChainEntry,
  type PointHistoryKind,
  type PointHistoryRow,
  ZERO_VISIBLE_ENTRY_TYPES,
} from "../../../domain/points/point-history";
import type {
  PointHistoryCursor,
  PointHistoryQuery,
  PointHistoryRepository,
} from "../../../usecases/ports/point-history-repository";
import { oauthClient } from "../schema/auth";
import { evaluationCriterion } from "../schema/evaluation-criterion";
import { pointAmountVisibility, pointLedgerEntry } from "../schema/point-ledger";

/**
 * 履歴に出す本人の行と、その増減対象の初回行・元取引の初回行・譲渡の反対側の行。
 */
const entry = alias(pointLedgerEntry, "entry");
const target = alias(pointLedgerEntry, "target");
const origin = alias(pointLedgerEntry, "origin");
const counterpart = alias(pointLedgerEntry, "counterpart");

/**
 * 行の種別から、履歴の操作の種類を求める式。
 * 種別と種類はコードの定数のため、引数にせず文に書く。
 */
const historyKindOfEntry = sql<PointHistoryKind>`CASE ${entry.entryType} ${sql.raw(
  Object.entries(HISTORY_KIND_OF_ENTRY_TYPE)
    .map(([entryType, kind]) => `WHEN '${entryType}' THEN '${kind}'`)
    .join(" "),
)} END`;

const TRANSFER_ENTRY_TYPES = entryTypesOfKind("TRANSFER");

/**
 * 行の実行単位が、新しい順の並びで`after`の位置より後にあるという条件。
 * 同じ実行単位の行は並び順の値が同じため、行の条件で実行単位を選べる。
 */
function isUnitAfter({
  createdAt,
  originLedgerEntryId,
  kind,
  isCorrection,
}: PointHistoryCursor): SQL {
  return sql`(${entry.createdAt}, ${entry.originLedgerEntryId}, ${historyKindOfEntry}, ${entry.isCorrection}) < (${createdAt}, ${originLedgerEntryId}, ${kind}, ${isCorrection ? 1 : 0})`;
}

/**
 * D1の`point_ledger_entry`を保存先とする、利用者の履歴の読み出し。
 * 1回の問い合わせで、ページの実行単位をCTEで選び、その実行単位の行を読む。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1usersuseridhistory
 * @see ../../../http/routes/point-history-routes.worker.test.ts
 */
export class D1PointHistoryRepository implements PointHistoryRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async listRows({
    userId,
    isOwner,
    kind,
    evaluationCriterionId,
    firstLedgerEntryId,
    after,
    offset,
    limit,
  }: PointHistoryQuery): Promise<PointHistoryRow[]> {
    const conditions = this.historyRowConditions({ userId, isOwner, kind });
    const page = this.db.$with("page").as(
      this.db
        .select({
          createdAt: entry.createdAt,
          originLedgerEntryId: entry.originLedgerEntryId,
          kind: historyKindOfEntry.as("kind"),
          isCorrection: entry.isCorrection,
        })
        .from(entry)
        .innerJoin(target, eq(target.id, entry.targetLedgerEntryId))
        .innerJoin(evaluationCriterion, eq(evaluationCriterion.id, entry.evaluationCriterionId))
        .where(
          and(
            conditions,
            evaluationCriterionId === undefined
              ? undefined
              : eq(entry.evaluationCriterionId, evaluationCriterionId),
            firstLedgerEntryId === undefined
              ? undefined
              : eq(entry.targetLedgerEntryId, firstLedgerEntryId),
            after === undefined ? undefined : isUnitAfter(after),
          ),
        )
        .groupBy(entry.createdAt, entry.originLedgerEntryId, historyKindOfEntry, entry.isCorrection)
        .orderBy(
          desc(entry.createdAt),
          desc(entry.originLedgerEntryId),
          desc(historyKindOfEntry),
          desc(entry.isCorrection),
        )
        .limit(limit)
        .offset(offset),
    );
    const rows = await this.db
      .with(page)
      .select({
        id: entry.id,
        entryType: entry.entryType,
        isCorrection: entry.isCorrection,
        createdAt: entry.createdAt,
        originLedgerEntryId: entry.originLedgerEntryId,
        targetLedgerEntryId: entry.targetLedgerEntryId,
        previousLedgerEntryId: entry.previousLedgerEntryId,
        evaluationCriterionId: entry.evaluationCriterionId,
        criterionName: evaluationCriterion.name,
        deltaAmount: entry.deltaAmount,
        receivedAt: target.receivedAt,
        // 対象月は行ごとに持つ（譲渡を起点とする分配では、元取引の譲渡の行にはなく、分配の行に譲渡を確定したUTCの年月がある）。
        evaluationMonth: entry.evaluationMonth,
        evaluationAt: origin.evaluationAt,
        counterpartyUserId: this.counterpartyUserId(),
        // 精算の呼び出し元は元取引の初回行だけに保存し、クライアントの行が削除されても記録を残す。
        settlementClientId: origin.settlementClientId,
        settlementClientName: oauthClient.name,
      })
      .from(page)
      // SQLiteは`CROSS JOIN`の左右を入れ替えないため、本人の全部の行ではなく、ページの実行単位から元取引の索引で行を読む。
      .crossJoin(entry)
      .innerJoin(target, eq(target.id, entry.targetLedgerEntryId))
      .innerJoin(evaluationCriterion, eq(evaluationCriterion.id, entry.evaluationCriterionId))
      .innerJoin(origin, eq(origin.id, entry.originLedgerEntryId))
      .leftJoin(oauthClient, eq(oauthClient.clientId, origin.settlementClientId))
      .where(
        and(
          eq(entry.originLedgerEntryId, page.originLedgerEntryId),
          eq(entry.createdAt, page.createdAt),
          eq(entry.isCorrection, page.isCorrection),
          eq(historyKindOfEntry, page.kind),
          conditions,
        ),
      )
      .orderBy(
        desc(page.createdAt),
        desc(page.originLedgerEntryId),
        desc(page.kind),
        desc(page.isCorrection),
        asc(entry.evaluationCriterionId),
        asc(entry.id),
      );
    // 対象の初回行が受領済みの行だけを読むため、受領日時は必ずある。
    return rows.map((row) => ({ ...row, receivedAt: row.receivedAt! }));
  }

  listChains(targetLedgerEntryIds: readonly string[]): Promise<LedgerChainEntry[]> {
    return this.db
      .select({
        id: pointLedgerEntry.id,
        targetLedgerEntryId: pointLedgerEntry.targetLedgerEntryId,
        previousLedgerEntryId: pointLedgerEntry.previousLedgerEntryId,
        deltaAmount: pointLedgerEntry.deltaAmount,
      })
      .from(pointLedgerEntry)
      .where(
        sql`${pointLedgerEntry.targetLedgerEntryId} IN (SELECT value FROM json_each(${JSON.stringify(targetLedgerEntryIds)}))`,
      );
  }

  // --------------------------------------------------

  /**
   * ページの実行単位を選ぶ文と、その実行単位の行を読む文で共通の、履歴に出す行の条件。
   * 本人の行で、増減対象の初回行が受領済みで、増減が0でないか評価の初回行であるものとする。
   * 公開の取得では、評価軸が公開で、残高か、累計評価額へ反映する行の累計評価額を本人が公開した行に限る。
   * `entry`・`target`・`evaluation_criterion`を結合した文で使う。
   */
  private historyRowConditions({
    userId,
    isOwner,
    kind,
  }: Pick<PointHistoryQuery, "userId" | "isOwner" | "kind">): SQL {
    return and(
      eq(entry.userId, userId),
      isNotNull(target.receivedAt),
      // 金額は正規化した文字列で保存するため、0は`'0'`だけで表す。
      or(
        sql`${entry.deltaAmount} <> '0'`,
        and(
          eq(entry.id, entry.targetLedgerEntryId),
          inArray(entry.entryType, ZERO_VISIBLE_ENTRY_TYPES),
        ),
      ),
      kind === undefined ? undefined : inArray(entry.entryType, entryTypesOfKind(kind)),
      isOwner ? undefined : this.publicRowCondition(),
    )!;
  }

  /**
   * 公開の取得で、行の評価軸と金額を公開しているかの条件。
   * 金額の公開範囲の行がなければ、両方とも非公開とする。
   */
  private publicRowCondition(): SQL {
    return and(
      eq(evaluationCriterion.isPublic, true),
      exists(
        this.db
          .select({ userId: pointAmountVisibility.userId })
          .from(pointAmountVisibility)
          .where(
            and(
              eq(pointAmountVisibility.userId, entry.userId),
              eq(pointAmountVisibility.evaluationCriterionId, entry.evaluationCriterionId),
              or(
                eq(pointAmountVisibility.isBalancePublic, true),
                and(
                  eq(entry.affectsEvaluationTotal, true),
                  eq(pointAmountVisibility.isEvaluationTotalPublic, true),
                ),
              ),
            ),
          ),
      ),
    )!;
  }

  /**
   * 譲渡の行で、同じ譲渡の反対側の行の利用者を求める式。
   * 譲渡以外の行と、相手が決まっていない行は`NULL`とする。
   */
  private counterpartyUserId(): SQL<string | null> {
    const counterpartUser = this.db
      .select({ userId: counterpart.userId })
      .from(counterpart)
      .where(
        and(
          eq(counterpart.originLedgerEntryId, entry.originLedgerEntryId),
          inArray(counterpart.entryType, TRANSFER_ENTRY_TYPES),
          ne(counterpart.entryType, entry.entryType),
        ),
      );
    return sql<
      string | null
    >`CASE WHEN ${inArray(entry.entryType, TRANSFER_ENTRY_TYPES)} THEN (${counterpartUser}) END`;
  }
}
