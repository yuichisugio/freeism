import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { isEnumValue, isJson } from "../column-checks.ts";
import { amount, tickCount } from "../decimal-columns.ts";
import { user } from "./auth.ts";

/**
 * 計算条件を構成する、評価軸1件分の割合と表示名。
 * 配列の順を表示順とする。
 */
export interface PointPackageComponent {
  evaluationCriterionId: string;
  /** パッケージを展開した後の割合。 */
  weight: number;
  /** 取得時の最小単位。 */
  minimumUnit: string;
  /** 取得時の即決の許可。 */
  buyNowEnabled: boolean;
  /** 公開表示名。非公開の評価軸では`null`とする。 */
  publicName: string | null;
}

/**
 * 商材の情報と計算条件を含むオークション。
 * 開始以降の計算条件の変更は、マイグレーションのトリガーで拒否する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#auction
 */
export const auction = sqliteTable(
  "auction",
  {
    id: text("id").primaryKey(),
    sellerUserId: text("seller_user_id")
      .notNull()
      .references(() => user.id),
    providerId: text("provider_id").notNull(),
    packageNames: text("package_names", { mode: "json" }).$type<string[]>().notNull().default([]),
    pointPackageComponents: text("point_package_components", { mode: "json" })
      .$type<PointPackageComponent[]>()
      .notNull(),
    title: text("title").notNull(),
    description: text("description"),
    externalUrls: text("external_urls", { mode: "json" }).$type<string[]>().notNull().default([]),
    quantity: integer("quantity").notNull(),
    startsAt: integer("starts_at", { mode: "timestamp_ms" }).notNull(),
    endsAt: integer("ends_at", { mode: "timestamp_ms" }).notNull(),
    buyNowPriceTickCount: tickCount("buy_now_price_tick_count"),
    // drizzle-kitはBigNumberの既定値をJSONの文字列で出力するため、SQLで書く。
    currentPrice: amount("current_price")
      .notNull()
      .default(sql`'0'`),
    extensionThresholdSeconds: integer("extension_threshold_seconds"),
    extensionDurationSeconds: integer("extension_duration_seconds"),
    maxExtensions: integer("max_extensions"),
    extensionCount: integer("extension_count").notNull().default(0),
    status: text("status", { enum: ["SCHEDULED", "OPEN", "CLOSING", "CANCELLED"] }).notNull(),
    version: integer("version").notNull().default(1),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    check("auction_status_check", isEnumValue(table.status)),
    check("auction_package_names_check", isJson(table.packageNames, "array")),
    check("auction_components_check", isJson(table.pointPackageComponents, "array")),
    check("auction_external_urls_check", isJson(table.externalUrls, "array")),
    check("auction_quantity_check", sql`${table.quantity} >= 1`),
    check("auction_period_check", sql`${table.startsAt} < ${table.endsAt}`),
    // 延長する場合は、3つの列をすべて持つ。
    check(
      "auction_extension_rule_check",
      sql`(${table.extensionThresholdSeconds} IS NULL) = (${table.maxExtensions} IS NULL) AND (${table.extensionDurationSeconds} IS NULL) = (${table.maxExtensions} IS NULL)`,
    ),
    check(
      "auction_extension_range_check",
      sql`${table.extensionThresholdSeconds} BETWEEN 1 AND 3600 AND ${table.extensionDurationSeconds} BETWEEN 1 AND 3600 AND ${table.maxExtensions} BETWEEN 1 AND 100`,
    ),
    check(
      "auction_extension_count_check",
      sql`${table.extensionCount} BETWEEN 0 AND coalesce(${table.maxExtensions}, 0)`,
    ),
    index("auction_status_starts_at_idx").on(table.status, table.startsAt),
    index("auction_status_ends_at_idx").on(table.status, table.endsAt),
    index("auction_created_at_idx").on(table.createdAt),
    index("auction_seller_created_at_idx").on(table.sellerUserId, table.createdAt),
  ],
);
