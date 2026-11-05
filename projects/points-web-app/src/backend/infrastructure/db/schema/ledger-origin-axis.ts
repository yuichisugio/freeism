import { check, index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { ORIGIN_AXIS_KINDS } from "../../../domain/corrections/correction-trigger";
import { isOneOf } from "../columns/column-checks";
import { evaluationCriterion } from "./evaluation-criterion";
import { pointLedgerEntry } from "./point-ledger";

/**
 * 元取引が計算元に使った軸。
 * 初回の分配と訂正の各確定で、その実行で読んだ軸（重みが0で除いた軸も含む）を`INSERT OR IGNORE`で書く。
 * 訂正の契機が、変わり得る軸から依存先の元取引を探すために使う。
 * `reference_at`は元取引の初回行の`created_at`（位置の時刻）とする。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 */
export const ledgerOriginAxis = sqliteTable(
  "ledger_origin_axis",
  {
    originLedgerEntryId: text("origin_ledger_entry_id")
      .notNull()
      .references(() => pointLedgerEntry.id),
    evaluationCriterionId: text("evaluation_criterion_id")
      .notNull()
      .references(() => evaluationCriterion.id, { onDelete: "restrict" }),
    kind: text("kind", { enum: ORIGIN_AXIS_KINDS }).notNull(),
    referenceAt: integer("reference_at").notNull(),
  },
  (table) => [
    // 同じ軸を重みと代用元の両方に使う元取引もあり、汚れの判定が種類で異なるため、種類も主キーに含める。
    primaryKey({ columns: [table.originLedgerEntryId, table.evaluationCriterionId, table.kind] }),
    // 軸を、ある位置より後に読んだ元取引を位置の順に探す。
    index("ledger_origin_axis_criterion_reference_at_idx").on(
      table.evaluationCriterionId,
      table.referenceAt,
      table.originLedgerEntryId,
    ),
    check("ledger_origin_axis_kind_check", isOneOf(table.kind, ORIGIN_AXIS_KINDS)),
  ],
);
