import { sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import type { OriginAxisKind } from "../../../domain/corrections/correction-trigger";
import { ledgerOriginAxis } from "../schema/ledger-origin-axis";

/**
 * 元取引が計算元に使った軸を、確定と同じ`db.batch()`へ入れる文を返す。
 * 同じ元取引の続きや訂正の確定で同じ軸を読み直すため、記録済みの軸は重ねずに読み飛ばす。
 * 軸がなければ文を返さない。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 * @see ../../../usecases/distribution/advance-distribution.worker.test.ts
 */
export function recordOriginAxesQueries(
  db: DrizzleD1Database,
  {
    originLedgerEntryId,
    referenceAt,
    kind,
    evaluationCriterionIds,
  }: {
    originLedgerEntryId: string;
    referenceAt: number;
    kind: OriginAxisKind;
    evaluationCriterionIds: readonly string[];
  },
): BatchItem<"sqlite">[] {
  if (evaluationCriterionIds.length === 0) return [];
  // 挿入の列は表の列の順に並べ、`ON CONFLICT`の構文の曖昧さを避けるため`WHERE true`を付ける。
  const axes = sql`SELECT ${originLedgerEntryId}, value, ${kind}, ${referenceAt} FROM json_each(${JSON.stringify(evaluationCriterionIds)}) WHERE true`;
  return [db.insert(ledgerOriginAxis).select(axes).onConflictDoNothing()];
}

/**
 * 複数の元取引が同じ軸を計算元に使ったことを、確定と同じ`db.batch()`へ入れる文を返す。
 * 代用評価の組を作る回で、組ごとの代用元の軸を記録する。
 * 元取引がなければ文を返さない。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 * @see ../../../usecases/corrections/advance-correction-trigger.worker.test.ts
 */
export function recordOriginsAxisQueries(
  db: DrizzleD1Database,
  {
    originLedgerEntryIds,
    referenceAt,
    kind,
    evaluationCriterionId,
  }: {
    originLedgerEntryIds: readonly string[];
    referenceAt: number;
    kind: OriginAxisKind;
    evaluationCriterionId: string;
  },
): BatchItem<"sqlite">[] {
  if (originLedgerEntryIds.length === 0) return [];
  const axes = sql`SELECT value, ${evaluationCriterionId}, ${kind}, ${referenceAt} FROM json_each(${JSON.stringify(originLedgerEntryIds)}) WHERE true`;
  return [db.insert(ledgerOriginAxis).select(axes).onConflictDoNothing()];
}
