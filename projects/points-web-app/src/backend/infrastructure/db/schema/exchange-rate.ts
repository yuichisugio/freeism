import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { EXCHANGE_RATE_STATUSES } from "../../../domain/exchange-rates/exchange-rate";
import { amount } from "../columns/amount-column";
import { isOneOf } from "../columns/column-checks";
import { evaluationCriterion } from "./evaluation-criterion";

/**
 * 交換の方向ごとの現在の倍率。
 * バージョンは持たず、完全削除では行を物理削除する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#交換する仕組みの係数を設定
 */
export const exchangeRate = sqliteTable(
  "exchange_rate",
  {
    sourceEvaluationCriterionId: text("source_evaluation_criterion_id")
      .notNull()
      .references(() => evaluationCriterion.id, { onDelete: "restrict" }),
    targetEvaluationCriterionId: text("target_evaluation_criterion_id")
      .notNull()
      .references(() => evaluationCriterion.id, { onDelete: "restrict" }),
    multiplier: amount("multiplier").notNull(),
    status: text("status", { enum: EXCHANGE_RATE_STATUSES }).notNull().default("ACTIVE"),
    version: integer("version").notNull().default(1),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.sourceEvaluationCriterionId, table.targetEvaluationCriterionId],
    }),
    index("exchange_rate_target_source_idx").on(
      table.targetEvaluationCriterionId,
      table.sourceEvaluationCriterionId,
    ),
    check(
      "exchange_rate_direction_check",
      sql`${table.sourceEvaluationCriterionId} <> ${table.targetEvaluationCriterionId}`,
    ),
    check("exchange_rate_status_check", isOneOf(table.status, EXCHANGE_RATE_STATUSES)),
  ],
);
