import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

import {
  POINT_PACKAGE_COMPONENT_TYPES,
  POINT_PACKAGE_STATUSES,
} from "../../../domain/point-packages/point-package";
import { isBooleanInteger, isJsonArray, isOneOf } from "../columns/column-checks";
import { organization, user } from "./auth";
import { evaluationCriterion } from "./evaluation-criterion";

/**
 * 公式パッケージの業務レコード。
 * 管理者は、`organization_id`のOrganizationの`member`で表す。
 * 他のパッケージの構成や本人設定のバージョンから参照済みのパッケージは、参照元の`RESTRICT`により削除できない。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの作成更新削除
 */
export const pointPackage = sqliteTable(
  "point_package",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    description: text("description"),
    relatedUrls: text("related_urls", { mode: "json" }).$type<string[]>().notNull().default([]),
    status: text("status", { enum: POINT_PACKAGE_STATUSES }).notNull().default("INACTIVE"),
    isPublic: integer("is_public", { mode: "boolean" }).notNull().default(false),
    version: integer("version").notNull().default(1),
    updatedByUserId: text("updated_by_user_id")
      .notNull()
      .references(() => user.id),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("point_package_organization_uidx").on(table.organizationId),
    check("point_package_related_urls_check", isJsonArray(table.relatedUrls)),
    check("point_package_status_check", isOneOf(table.status, POINT_PACKAGE_STATUSES)),
    check("point_package_is_public_check", isBooleanInteger(table.isPublic)),
  ],
);

/**
 * パッケージの構成と利用状態のバージョン。
 * 構成の表示順を除き不変とし、子パッケージだけの変更では子のバージョンだけを足す。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#設定履歴と子パッケージのバージョン管理
 */
export const pointPackageVersion = sqliteTable(
  "point_package_version",
  {
    id: text("id").primaryKey(),
    pointPackageId: text("point_package_id")
      .notNull()
      .references(() => pointPackage.id, { onDelete: "cascade" }),
    status: text("status", { enum: POINT_PACKAGE_STATUSES }).notNull(),
    effectiveAt: integer("effective_at").notNull(),
  },
  (table) => [
    uniqueIndex("point_package_version_package_effective_at_uidx").on(
      table.pointPackageId,
      table.effectiveAt,
    ),
    check("point_package_version_status_check", isOneOf(table.status, POINT_PACKAGE_STATUSES)),
  ],
);

/**
 * バージョンごとの直接の構成要素。
 * 評価軸と子パッケージのどちらか一方だけを参照する。
 * 表示順は計算に使わず、並べ替えだけの変更では最新のバージョンの行を書き換える。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export const pointPackageComponentVersion = sqliteTable(
  "point_package_component_version",
  {
    id: text("id").primaryKey(),
    pointPackageVersionId: text("point_package_version_id")
      .notNull()
      .references(() => pointPackageVersion.id, { onDelete: "cascade" }),
    componentType: text("component_type", { enum: POINT_PACKAGE_COMPONENT_TYPES }).notNull(),
    evaluationCriterionId: text("evaluation_criterion_id").references(
      () => evaluationCriterion.id,
      { onDelete: "restrict" },
    ),
    childPointPackageId: text("child_point_package_id").references(() => pointPackage.id, {
      onDelete: "restrict",
    }),
    weight: integer("weight").notNull(),
    displayOrder: integer("display_order").notNull(),
  },
  (table) => [
    index("point_package_component_version_version_display_order_idx").on(
      table.pointPackageVersionId,
      table.displayOrder,
    ),
    uniqueIndex("point_package_component_version_version_criterion_uidx")
      .on(table.pointPackageVersionId, table.evaluationCriterionId)
      .where(sql`${table.evaluationCriterionId} IS NOT NULL`),
    uniqueIndex("point_package_component_version_version_child_package_uidx")
      .on(table.pointPackageVersionId, table.childPointPackageId)
      .where(sql`${table.childPointPackageId} IS NOT NULL`),
    index("point_package_component_version_criterion_idx").on(table.evaluationCriterionId),
    index("point_package_component_version_child_package_idx").on(table.childPointPackageId),
    check(
      "point_package_component_version_component_type_check",
      isOneOf(table.componentType, POINT_PACKAGE_COMPONENT_TYPES),
    ),
    check(
      "point_package_component_version_target_check",
      sql`(${table.componentType} = 'AXIS' AND ${table.evaluationCriterionId} IS NOT NULL AND ${table.childPointPackageId} IS NULL) OR (${table.componentType} = 'PACKAGE' AND ${table.evaluationCriterionId} IS NULL AND ${table.childPointPackageId} IS NOT NULL)`,
    ),
    check(
      "point_package_component_version_weight_check",
      sql`${table.weight} BETWEEN 1 AND ${sql.raw(String(Number.MAX_SAFE_INTEGER))}`,
    ),
    check(
      "point_package_component_version_display_order_check",
      sql`${table.displayOrder} BETWEEN 0 AND 999`,
    ),
  ],
);
