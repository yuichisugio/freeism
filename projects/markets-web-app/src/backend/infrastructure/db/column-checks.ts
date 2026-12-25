import { type SQL, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";

/** 列の値が、列の`enum`に並べた値のどれかであることを検査する式を作る。 */
export function isEnumValue(column: SQLiteColumn): SQL {
  const values = column.enumValues!.map((value) => `'${value}'`).join(", ");
  return sql`${column} IN (${sql.raw(values)})`;
}

/** 列の値が、JSONの配列かオブジェクトであることを検査する式を作る。 */
export function isJson(column: SQLiteColumn, type: "array" | "object"): SQL {
  return sql`json_type(${column}) = ${sql.raw(`'${type}'`)}`;
}
