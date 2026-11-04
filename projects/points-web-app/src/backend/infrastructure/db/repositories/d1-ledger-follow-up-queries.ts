import { and, eq, notExists, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import {
  createIdempotencyResult,
  IDEMPOTENCY_RESULT_TTL_MS,
  type IdempotencyResult,
  type IdempotencyScope,
} from "../../../domain/idempotency/idempotency-result";
import { createPrefixedId } from "../../../domain/ids/prefixed-id";
import { idempotencyResult } from "../schema/idempotency-result";
import { ledgerFollowUp } from "../schema/ledger-follow-up";
import { pointLedgerEntry } from "../schema/point-ledger";
import { saveIdempotencyResultQueries } from "./d1-idempotency-result-repository";

/**
 * 分配などの続きが残る操作の確定結果と、続きを進める元取引の登録を、操作本体と同じ`db.batch()`へ入れる文を返す。
 * 結果は未完了（`follow_up_pending = 1`・期限なし）で作り、`data`はそのまま保存する。
 * 続きの行の配る軸・反映区分・基準時刻は、同じbatchで先に挿入した元取引の初回行から写す。
 * 続きは、全段階を確定した回の`finishLedgerFollowUpQueries`で消す。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 * @see ../../../usecases/distribution/advance-distribution.worker.test.ts
 */
export function startLedgerFollowUpQueries<TData>(
  db: DrizzleD1Database,
  {
    committedAt,
    originLedgerEntryIds,
    ...result
  }: {
    scope: IdempotencyScope;
    requestHash: string;
    status: number;
    resultId: string | null;
    data: TData;
    committedAt: number;
    originLedgerEntryIds: readonly [string, ...string[]];
  },
): { result: IdempotencyResult<TData>; queries: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] } {
  const pending = createIdempotencyResult({
    ...result,
    committedAt,
    completed: false,
    followUpPending: true,
  });
  const id = createPrefixedId("idem");
  // 挿入の列は表の列の順に並べる。
  const origins = db
    .select({
      originLedgerEntryId: pointLedgerEntry.id,
      idempotencyResultId: sql`${id}`.as("idempotency_result_id"),
      evaluationCriterionId: pointLedgerEntry.evaluationCriterionId,
      affectsEvaluationTotal: pointLedgerEntry.affectsEvaluationTotal,
      referenceAt: pointLedgerEntry.createdAt,
      createdAt: sql`${committedAt}`.as("created_at"),
    })
    .from(pointLedgerEntry)
    .where(
      sql`${pointLedgerEntry.id} IN (SELECT value FROM json_each(${JSON.stringify(originLedgerEntryIds)}))`,
    );
  return {
    result: pending,
    queries: [
      ...saveIdempotencyResultQueries(db, pending, id),
      db.insert(ledgerFollowUp).select(origins),
    ],
  };
}

/**
 * 元取引の全段階を確定した回に、同じ`db.batch()`へ入れる文を返す。
 * 元取引の続きの行を消し、同じ結果に残る続きがなければ、結果を完了（`follow_up_pending = 0`・完了から24時間の期限）にする。
 * `data`に`completion`があれば`COMPLETED`へ書き換え、ない操作（フォームの譲渡）では足さない。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */
export function finishLedgerFollowUpQueries(
  db: DrizzleD1Database,
  {
    originLedgerEntryId,
    idempotencyResultId,
    completedAt,
  }: { originLedgerEntryId: string; idempotencyResultId: string; completedAt: number },
) {
  return [
    db.delete(ledgerFollowUp).where(eq(ledgerFollowUp.originLedgerEntryId, originLedgerEntryId)),
    db
      .update(idempotencyResult)
      .set({
        followUpPending: false,
        expiresAt: completedAt + IDEMPOTENCY_RESULT_TTL_MS,
        resultBody: sql`json_replace(${idempotencyResult.resultBody}, '$.completion', 'COMPLETED')`,
      })
      .where(
        and(
          eq(idempotencyResult.id, idempotencyResultId),
          notExists(
            db
              .select({ originLedgerEntryId: ledgerFollowUp.originLedgerEntryId })
              .from(ledgerFollowUp)
              .where(eq(ledgerFollowUp.idempotencyResultId, idempotencyResultId)),
          ),
        ),
      ),
  ] as const;
}
