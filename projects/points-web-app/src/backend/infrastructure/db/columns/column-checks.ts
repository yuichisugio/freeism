import { type SQL, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";

/**
 * 列挙値の列が、決めた値のどれかであることを検査する式を返す。
 * `NULL`を許す列では、`NULL`も通す。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export function isOneOf(column: SQLiteColumn, values: readonly string[]): SQL {
  return sql`${column} IN (${sql.raw(values.map((value) => `'${value}'`).join(", "))})`;
}

/**
 * 真偽値の列が0・1であることを検査する式を返す。
 */
export function isBooleanInteger(column: SQLiteColumn): SQL {
  return sql`${column} IN (0, 1)`;
}

/**
 * JSONの列が、配列のJSONであることを検査する式を返す。
 */
export function isJsonArray(column: SQLiteColumn): SQL {
  return sql`json_valid(${column}) AND json_type(${column}) = 'array'`;
}
