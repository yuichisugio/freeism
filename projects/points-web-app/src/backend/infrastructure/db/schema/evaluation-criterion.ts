import { check, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

import {
  AUTO_DISTRIBUTION_MODES,
  EVALUATION_CRITERION_STATUSES,
} from "../../../domain/evaluation-criteria/evaluation-criterion";
import { amount } from "../columns/amount-column";
import { isBooleanInteger, isJsonArray, isOneOf } from "../columns/column-checks";
import { organization, user } from "./auth";

/**
 * 評価軸の業務レコード。
 * 管理者は、`organization_id`のOrganizationの`member`で表す。
 * 参照済みの評価軸は、参照元の`RESTRICT`により削除できない。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸の作成更新削除
 */
export const evaluationCriterion = sqliteTable(
  "evaluation_criterion",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    description: text("description").notNull(),
    relatedUrls: text("related_urls", { mode: "json" }).$type<string[]>().notNull().default([]),
    status: text("status", { enum: EVALUATION_CRITERION_STATUSES }).notNull().default("INACTIVE"),
    isPublic: integer("is_public", { mode: "boolean" }).notNull().default(false),
    transferEnabled: integer("transfer_enabled", { mode: "boolean" }).notNull().default(true),
    exchangeEnabled: integer("exchange_enabled", { mode: "boolean" }).notNull().default(true),
    buyNowEnabled: integer("buy_now_enabled", { mode: "boolean" }).notNull().default(true),
    version: integer("version").notNull().default(1),
    updatedByUserId: text("updated_by_user_id")
      .notNull()
      .references(() => user.id),
    statusChangedByUserId: text("status_changed_by_user_id").references(() => user.id),
    statusChangedAt: integer("status_changed_at"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("evaluation_criterion_organization_uidx").on(table.organizationId),
    check("evaluation_criterion_related_urls_check", isJsonArray(table.relatedUrls)),
    check(
      "evaluation_criterion_status_check",
      isOneOf(table.status, EVALUATION_CRITERION_STATUSES),
    ),
    check("evaluation_criterion_is_public_check", isBooleanInteger(table.isPublic)),
    check("evaluation_criterion_transfer_enabled_check", isBooleanInteger(table.transferEnabled)),
    check("evaluation_criterion_exchange_enabled_check", isBooleanInteger(table.exchangeEnabled)),
    check("evaluation_criterion_buy_now_enabled_check", isBooleanInteger(table.buyNowEnabled)),
  ],
);

/**
 * 評価軸の計算条件の不変のバージョン。
 * 作成時と、分配方式・最小単位・利用状態の変更時に行を足す。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#設定履歴と子パッケージのバージョン管理
 */
export const evaluationCriterionVersion = sqliteTable(
  "evaluation_criterion_version",
  {
    id: text("id").primaryKey(),
    evaluationCriterionId: text("evaluation_criterion_id")
      .notNull()
      .references(() => evaluationCriterion.id, { onDelete: "cascade" }),
    autoDistributionMode: text("auto_distribution_mode", {
      enum: AUTO_DISTRIBUTION_MODES,
    }).notNull(),
    minimumUnit: amount("minimum_unit").notNull(),
    status: text("status", { enum: EVALUATION_CRITERION_STATUSES }).notNull(),
    effectiveAt: integer("effective_at").notNull(),
  },
  (table) => [
    uniqueIndex("evaluation_criterion_version_criterion_effective_at_uidx").on(
      table.evaluationCriterionId,
      table.effectiveAt,
    ),
    check(
      "evaluation_criterion_version_auto_distribution_mode_check",
      isOneOf(table.autoDistributionMode, AUTO_DISTRIBUTION_MODES),
    ),
    check(
      "evaluation_criterion_version_status_check",
      isOneOf(table.status, EVALUATION_CRITERION_STATUSES),
    ),
  ],
);
