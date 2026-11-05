import { and, desc, eq, type SQL, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { alias } from "drizzle-orm/sqlite-core";

import type {
  EvaluationResultKind,
  EvaluationResultRow,
} from "../../../domain/points/evaluation-result";
import { parseAmount } from "../../../domain/money/amount";
import type {
  EvaluationResultQuery,
  EvaluationResultRepository,
} from "../../../usecases/ports/evaluation-result-repository";
import { monthlyEvaluationSettingVersion } from "../schema/monthly-evaluation-setting";
import { isEvaluationResultEntry, pointLedgerEntry } from "../schema/point-ledger";

/**
 * 一覧に出す評価の初回行と、その増減対象の行。
 */
const entry = alias(pointLedgerEntry, "entry");
const targetEntry = alias(pointLedgerEntry, "target_entry");

/**
 * 代用評価の行が参照する月別設定のバージョン。
 * 直接評価の行は参照しないため、外部結合で`NULL`になる。
 */
const settingVersion = alias(monthlyEvaluationSettingVersion, "setting_version");

/**
 * 評価を登録した操作者と、初回の通信ID。
 * 代用評価の行は持たないため、参照する月別設定のバージョンの値を使う。
 */
const actorUserIdOfEntry = sql<
  string | null
>`COALESCE(${settingVersion.actorUserId}, ${entry.actorUserId})`;
const requestIdOfEntry = sql<string>`COALESCE(${settingVersion.requestId}, ${entry.requestId})`;

/**
 * D1の`point_ledger_entry`を保存先とする、評価結果一覧の読み出し。
 * 1回の問い合わせで、ページの初回行のIDをCTEで選び、その初回行と増減対象の全行の増減額を読む。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidevaluations
 * @see ../../../http/routes/evaluation-result-routes.worker.test.ts
 */
export class D1EvaluationResultRepository implements EvaluationResultRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async listRows({
    evaluationCriterionId,
    evaluationMonth,
    firstLedgerEntryId,
    actorUserId,
    requestId,
    offset,
    limit,
  }: EvaluationResultQuery): Promise<EvaluationResultRow[]> {
    const page = this.db.$with("page").as(
      this.db
        // 外側の文で`point_ledger_entry`の列と名前が重ならないよう、CTEの列に別名を付ける。
        .select({
          firstLedgerEntryId: sql<string>`${entry.id}`.as("first_ledger_entry_id"),
          createdAt: sql<number>`${entry.createdAt}`.as("first_ledger_entry_created_at"),
        })
        .from(this.entrySource(firstLedgerEntryId))
        .leftJoin(settingVersion, eq(settingVersion.id, entry.monthlyEvaluationSettingVersionId))
        .where(
          and(
            eq(entry.evaluationCriterionId, evaluationCriterionId),
            isEvaluationResultEntry(entry),
            evaluationMonth === undefined ? undefined : eq(entry.evaluationMonth, evaluationMonth),
            firstLedgerEntryId === undefined ? undefined : eq(entry.id, firstLedgerEntryId),
            actorUserId === undefined ? undefined : sql`${actorUserIdOfEntry} = ${actorUserId}`,
            requestId === undefined ? undefined : sql`${requestIdOfEntry} = ${requestId}`,
          ),
        )
        .orderBy(desc(entry.createdAt), desc(entry.id))
        .limit(limit)
        .offset(offset),
    );
    const targetDeltaAmounts = this.db
      .select({ amounts: sql`json_group_array(${targetEntry.deltaAmount})` })
      .from(targetEntry)
      .where(eq(targetEntry.targetLedgerEntryId, entry.id));
    const rows = await this.db
      .with(page)
      .select({
        id: entry.id,
        entryType: entry.entryType,
        evaluationMonth: entry.evaluationMonth,
        evaluationAt: entry.evaluationAt,
        deltaAmount: entry.deltaAmount,
        targetDeltaAmounts: sql<string>`(${targetDeltaAmounts})`,
        recipientType: entry.recipientType,
        recipientProfileUrls: entry.recipientProfileUrls,
        recipientAccountsOrigin: entry.recipientAccountsOrigin,
        recipientAccountsUserId: entry.recipientAccountsUserId,
        recipientProvider: entry.recipientProvider,
        recipientProviderAccountId: entry.recipientProviderAccountId,
        recipientProviderUsername: entry.recipientProviderUsername,
        resolutionResult: entry.resolutionResult,
        resolvedAccountsOrigin: entry.resolvedAccountsOrigin,
        resolvedAccountsUserId: entry.resolvedAccountsUserId,
        userId: entry.userId,
        receivedAt: entry.receivedAt,
        memo: entry.memo,
        actorUserId: actorUserIdOfEntry,
        requestId: requestIdOfEntry,
        createdAt: entry.createdAt,
      })
      .from(page)
      // SQLiteは`CROSS JOIN`の左右を入れ替えないため、ページの初回行から主キーで行を読む。
      .crossJoin(entry)
      .leftJoin(settingVersion, eq(settingVersion.id, entry.monthlyEvaluationSettingVersionId))
      .where(eq(entry.id, page.firstLedgerEntryId))
      .orderBy(desc(page.createdAt), desc(page.firstLedgerEntryId));
    return rows.map((row) => ({
      ...row,
      // 一覧の行は評価の種別に絞り、評価の種別の行は評価対象月を必ず持つ。
      entryType: row.entryType as EvaluationResultKind,
      evaluationMonth: row.evaluationMonth!,
      targetDeltaAmounts: (JSON.parse(row.targetDeltaAmounts) as string[]).map(parseAmount),
    }));
  }

  // --------------------------------------------------

  /**
   * ページの初回行を探す`point_ledger_entry`。
   * 初回履歴IDの絞り込みでは主キーで引き、それ以外は評価結果一覧の部分索引を新しい順にたどる。
   * 統計のないD1が評価軸と対象月の索引を選んで並べ替えないよう、部分索引を指定する。
   * 代用評価の操作者と通信IDは月別設定のバージョンにあるため、その絞り込みも操作者・通信IDの索引ではなく、この部分索引をたどって比べる。
   * drizzleは索引の指定を書けないため、`from`を文で書く。
   */
  private entrySource(firstLedgerEntryId: string | undefined): SQL {
    return firstLedgerEntryId === undefined
      ? sql`${pointLedgerEntry} AS ${entry} INDEXED BY point_ledger_entry_evaluation_result_idx`
      : sql`${pointLedgerEntry} AS ${entry}`;
  }
}
