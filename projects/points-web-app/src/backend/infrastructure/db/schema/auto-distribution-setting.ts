import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { DISTRIBUTION_BASES } from "../../../domain/auto-distribution/auto-distribution-setting";
import { amount } from "../columns/amount-column";
import { isBooleanInteger, isOneOf } from "../columns/column-checks";
import { user } from "./auth";
import { pointPackage } from "./point-package";

/**
 * 本人の自動分配設定のバージョン。
 * 登録の表示順を除き不変とし、行がなければ自動分配は無効とする。
 * `distribution_value`は、`PERCENT`では百分率、`FIXED_AMOUNT`では固定額を入れる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの設定自動分配
 */
export const autoDistributionSettingVersion = sqliteTable(
  "auto_distribution_setting_version",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    enabled: integer("enabled", { mode: "boolean" }).notNull(),
    distributionBasis: text("distribution_basis", { enum: DISTRIBUTION_BASES }),
    distributionValue: amount("distribution_value"),
    effectiveAt: integer("effective_at").notNull(),
  },
  (table) => [
    uniqueIndex("auto_distribution_setting_version_user_effective_at_uidx").on(
      table.userId,
      table.effectiveAt,
    ),
    check("auto_distribution_setting_version_enabled_check", isBooleanInteger(table.enabled)),
    check(
      "auto_distribution_setting_version_distribution_basis_check",
      isOneOf(table.distributionBasis, DISTRIBUTION_BASES),
    ),
    check(
      "auto_distribution_setting_version_distribution_check",
      sql`${table.enabled} = 0 OR (${table.distributionBasis} IS NOT NULL AND ${table.distributionValue} IS NOT NULL)`,
    ),
  ],
);

/**
 * 自動分配設定のバージョンごとの、公式パッケージの登録。
 * 並べ替えだけの変更では、最新のバージョンの行を書き換える。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export const autoDistributionTargetVersion = sqliteTable(
  "auto_distribution_target_version",
  {
    autoDistributionSettingVersionId: text("auto_distribution_setting_version_id")
      .notNull()
      .references(() => autoDistributionSettingVersion.id, { onDelete: "cascade" }),
    pointPackageId: text("point_package_id")
      .notNull()
      .references(() => pointPackage.id, { onDelete: "restrict" }),
    weight: integer("weight").notNull(),
    displayOrder: integer("display_order").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.autoDistributionSettingVersionId, table.pointPackageId] }),
    index("auto_distribution_target_version_package_idx").on(table.pointPackageId),
    check(
      "auto_distribution_target_version_weight_check",
      sql`${table.weight} BETWEEN 1 AND ${sql.raw(String(Number.MAX_SAFE_INTEGER))}`,
    ),
    check(
      "auto_distribution_target_version_display_order_check",
      sql`${table.displayOrder} BETWEEN 0 AND 99`,
    ),
  ],
);
