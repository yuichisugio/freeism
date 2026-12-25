import { check, index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { isBooleanInteger } from "../columns/column-checks";
import { evaluationCriterion } from "./evaluation-criterion";
import { idempotencyResult } from "./idempotency-result";
import { pointLedgerEntry } from "./point-ledger";

/**
 * 分配などの続きが残る元取引。
 * 続きの確定を待つ判定と、本人の再送・日次Cronでの続きに使い、全段階を確定した回で行を削除する。
 * `reference_at`は元取引の初回行の`created_at`（分配の基準時刻）とし、日次Cronは古い順に続きを進める。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#業務変更の一括確定
 */
export const ledgerFollowUp = sqliteTable(
  "ledger_follow_up",
  {
    originLedgerEntryId: text("origin_ledger_entry_id")
      .primaryKey()
      .references(() => pointLedgerEntry.id),
    idempotencyResultId: text("idempotency_result_id")
      .notNull()
      .references(() => idempotencyResult.id),
    evaluationCriterionId: text("evaluation_criterion_id")
      .notNull()
      .references(() => evaluationCriterion.id, { onDelete: "restrict" }),
    affectsEvaluationTotal: integer("affects_evaluation_total", { mode: "boolean" }).notNull(),
    referenceAt: integer("reference_at").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    index("ledger_follow_up_reference_at_idx").on(table.referenceAt, table.originLedgerEntryId),
    // 再送で同じ結果の続きを選び、最後の続きを終えたかを確かめる。
    index("ledger_follow_up_idempotency_result_idx").on(
      table.idempotencyResultId,
      table.referenceAt,
      table.originLedgerEntryId,
    ),
    check(
      "ledger_follow_up_affects_evaluation_total_check",
      isBooleanInteger(table.affectsEvaluationTotal),
    ),
  ],
);
