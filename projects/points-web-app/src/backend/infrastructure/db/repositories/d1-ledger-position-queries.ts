import { and, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import type { LedgerPosition } from "../../../domain/distribution/correction-closure";
import { isNotNullViolation } from "../d1-errors";
import { correctionTrigger } from "../schema/correction-trigger";
import { isOriginInitialEntry, pointLedgerEntry } from "../schema/point-ledger";

/**
 * 新しい元取引の初回行を作るbatchの先頭へ入れ、位置と確定の順の逆転を防ぐ文を返す。
 * `position`は、そのbatchで作る元取引のうち最も前の位置`(確定日時, 最初の行ID)`とする。
 * それより位置が後の元取引の初回行か訂正の契機が先に確定していれば、その行のNOT NULLの列をNULLにしようとしてbatch全体を取り消す。
 * 違反がなければ、どの行も書き換えない。
 * 取り消しの理由は`isOriginPositionInverted`で見分け、呼び出し側は確定の時刻を取り直す。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#宛先と配分の重み
 * @see ./d1-direct-evaluation-repository.worker.test.ts
 */
export function originPositionGuardQueries(
  db: DrizzleD1Database,
  { at, id }: LedgerPosition,
): BatchItem<"sqlite">[] {
  return [
    // 部分索引`(created_at, id) WHERE id = origin_ledger_entry_id`で、位置が後の初回行だけを引く。
    db
      .update(pointLedgerEntry)
      .set({ createdAt: sql`NULL` })
      .where(
        and(
          isOriginInitialEntry(pointLedgerEntry),
          sql`(${pointLedgerEntry.createdAt}, ${pointLedgerEntry.id}) > (${at}, ${id})`,
        ),
      ),
    db
      .update(correctionTrigger)
      .set({ referenceAt: sql`NULL` })
      .where(sql`(${correctionTrigger.referenceAt}, ${correctionTrigger.id}) > (${at}, ${id})`),
  ];
}

/**
 * 位置が後の元取引か訂正の契機が先に確定していたために、確定のbatchが取り消されたかを判定する。
 */
export function isOriginPositionInverted(error: unknown): boolean {
  return (
    isNotNullViolation(error, "point_ledger_entry.created_at") ||
    isNotNullViolation(error, "correction_trigger.reference_at")
  );
}
