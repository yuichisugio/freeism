import { and, eq, isNull, notExists, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import {
  IDEMPOTENCY_RESULT_TTL_MS,
  type IdempotencyResult,
} from "../../../domain/idempotency/idempotency-result";
import { correctionTrigger } from "../schema/correction-trigger";
import { idempotencyResult } from "../schema/idempotency-result";
import { ledgerFollowUp } from "../schema/ledger-follow-up";
import { pointLedgerEntry } from "../schema/point-ledger";
import { saveIdempotencyResultQueries } from "./d1-idempotency-result-repository";

/**
 * 分配などの続きが残る操作の確定結果と、続きを進める元取引の登録を、操作本体と同じ`db.batch()`へ入れる文を返す。
 * 結果は、呼び出し側が`followUpPending: true`で作ったものとし、`data`はそのまま保存する。
 * 続きの行は、全段階を確定した回の`finishLedgerFollowUpQueries`で消す。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 * @see ../../../usecases/distribution/advance-distribution.worker.test.ts
 */
export function startLedgerFollowUpQueries(
  db: DrizzleD1Database,
  {
    result,
    originLedgerEntryIds,
  }: { result: IdempotencyResult; originLedgerEntryIds: readonly [string, ...string[]] },
): [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] {
  return [
    ...saveIdempotencyResultQueries(db, result),
    ...registerLedgerFollowUpQueries(db, {
      idempotencyResultId: result.id,
      originLedgerEntryIds,
      registeredAt: result.createdAt,
    }),
  ];
}

/**
 * 保存済みか同じbatchで保存する冪等性の結果へ、続きを進める元取引を登録する文を返す。
 * 続きの行の配る軸・反映区分・基準時刻は、元取引の初回行から写すため、初回行は保存済みか、同じbatchのこの文より前で挿入する。
 * 複数の単位で確定する操作は、次の単位の確定で、`progressIdempotencyResultQueries`と同じbatchへ入れる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ../../../usecases/distribution/continue-follow-ups.worker.test.ts
 */
export function registerLedgerFollowUpQueries(
  db: DrizzleD1Database,
  {
    idempotencyResultId,
    originLedgerEntryIds,
    registeredAt,
  }: {
    idempotencyResultId: string;
    originLedgerEntryIds: readonly [string, ...string[]];
    registeredAt: number;
  },
) {
  // 挿入の列は表の列の順に並べる。
  const origins = db
    .select({
      originLedgerEntryId: pointLedgerEntry.id,
      idempotencyResultId: sql`${idempotencyResultId}`.as("idempotency_result_id"),
      evaluationCriterionId: pointLedgerEntry.evaluationCriterionId,
      affectsEvaluationTotal: pointLedgerEntry.affectsEvaluationTotal,
      referenceAt: pointLedgerEntry.createdAt,
      createdAt: sql`${registeredAt}`.as("created_at"),
    })
    .from(pointLedgerEntry)
    .where(
      sql`${pointLedgerEntry.id} IN (SELECT value FROM json_each(${JSON.stringify(originLedgerEntryIds)}))`,
    );
  return [db.insert(ledgerFollowUp).select(origins)] as const;
}

/**
 * 元取引の全段階を確定した回に、同じ`db.batch()`へ入れる文を返す。
 * 元取引の続きの行を消し、`finishIdempotencyResultQueries`で結果の残りを判定する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 * @see ../../../usecases/distribution/continue-follow-ups.worker.test.ts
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
    ...finishIdempotencyResultQueries(db, { idempotencyResultId, completedAt }),
  ] as const;
}

/**
 * 結果の続きか訂正の契機を終えた回に、同じ`db.batch()`の最後へ入れる文を返す。
 * 同じ結果に残る続きも未完了の訂正の契機もなければ、結果の`follow_up_pending`を0にする。
 * 要求本文にも残りの件がない結果（`input_pending = 0`）だけを完了にし、完了から24時間の期限を付ける。
 * 完了にする結果の`data`に`completion`があれば`COMPLETED`へ書き換え、ない操作（フォームの譲渡）では足さない。
 * 続きの行の削除と契機の完了は、同じbatchのこの文より前に入れる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */
export function finishIdempotencyResultQueries(
  db: DrizzleD1Database,
  { idempotencyResultId, completedAt }: { idempotencyResultId: string; completedAt: number },
) {
  const inputCompleted = sql`${idempotencyResult.inputPending} = 0`;
  return [
    db
      .update(idempotencyResult)
      .set({
        followUpPending: false,
        expiresAt: sql`CASE WHEN ${inputCompleted} THEN ${completedAt + IDEMPOTENCY_RESULT_TTL_MS} END`,
        resultBody: sql`CASE WHEN ${inputCompleted} THEN json_replace(${idempotencyResult.resultBody}, '$.completion', 'COMPLETED') ELSE ${idempotencyResult.resultBody} END`,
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
          notExists(
            db
              .select({ id: correctionTrigger.id })
              .from(correctionTrigger)
              .where(
                and(
                  eq(correctionTrigger.idempotencyResultId, idempotencyResultId),
                  isNull(correctionTrigger.completedAt),
                ),
              ),
          ),
        ),
      ),
  ] as const;
}
