import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { MONTHLY_EVALUATION_MODES } from "../../../domain/monthly-evaluation-settings/monthly-evaluation-setting";
import { amount } from "../columns/amount-column";
import { isOneOf } from "../columns/column-checks";
import { user } from "./auth";
import { evaluationCriterion } from "./evaluation-criterion";

/**
 * 付与先の評価軸と評価対象月の組ごとの、月別評価方式の設定の業務レコード。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 */
export const monthlyEvaluationSetting = sqliteTable(
  "monthly_evaluation_setting",
  {
    targetEvaluationCriterionId: text("target_evaluation_criterion_id")
      .notNull()
      .references(() => evaluationCriterion.id, { onDelete: "restrict" }),
    evaluationMonth: text("evaluation_month").notNull(),
    version: integer("version").notNull().default(1),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.targetEvaluationCriterionId, table.evaluationMonth] })],
);

/**
 * 月別評価方式の設定の、確定・再計算ごとの不変のバージョン。
 * 代用評価と方式切替の履歴行は、適用・除外したバージョンとしてこのバージョンを参照する。
 * `confirmation_hash`は、確定した月の試算の検証値とし、再送で確定済みの月の検証値を組み直すために使う。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export const monthlyEvaluationSettingVersion = sqliteTable(
  "monthly_evaluation_setting_version",
  {
    id: text("id").primaryKey(),
    targetEvaluationCriterionId: text("target_evaluation_criterion_id").notNull(),
    evaluationMonth: text("evaluation_month").notNull(),
    evaluationMode: text("evaluation_mode", { enum: MONTHLY_EVALUATION_MODES }).notNull(),
    sourceEvaluationCriterionId: text("source_evaluation_criterion_id").references(
      () => evaluationCriterion.id,
      { onDelete: "restrict" },
    ),
    coefficient: amount("coefficient"),
    actorUserId: text("actor_user_id")
      .notNull()
      .references(() => user.id),
    requestId: text("request_id").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    csvRowNumber: integer("csv_row_number"),
    effectiveAt: integer("effective_at").notNull(),
    confirmationHash: text("confirmation_hash").notNull(),
  },
  (table) => [
    foreignKey({
      name: "monthly_evaluation_setting_version_setting_fk",
      columns: [table.targetEvaluationCriterionId, table.evaluationMonth],
      foreignColumns: [
        monthlyEvaluationSetting.targetEvaluationCriterionId,
        monthlyEvaluationSetting.evaluationMonth,
      ],
    }).onDelete("restrict"),
    uniqueIndex("monthly_evaluation_setting_version_setting_effective_at_uidx").on(
      table.targetEvaluationCriterionId,
      table.evaluationMonth,
      table.effectiveAt,
    ),
    uniqueIndex("monthly_evaluation_setting_version_request_uidx").on(
      table.actorUserId,
      table.idempotencyKey,
      table.targetEvaluationCriterionId,
      table.evaluationMonth,
    ),
    check(
      "monthly_evaluation_setting_version_evaluation_mode_check",
      isOneOf(table.evaluationMode, MONTHLY_EVALUATION_MODES),
    ),
    check(
      "monthly_evaluation_setting_version_substitution_check",
      sql`(${table.evaluationMode} = 'DIRECT' AND ${table.sourceEvaluationCriterionId} IS NULL AND ${table.coefficient} IS NULL) OR (${table.evaluationMode} = 'SUBSTITUTION' AND ${table.sourceEvaluationCriterionId} IS NOT NULL AND ${table.coefficient} IS NOT NULL AND ${table.sourceEvaluationCriterionId} <> ${table.targetEvaluationCriterionId})`,
    ),
  ],
);
