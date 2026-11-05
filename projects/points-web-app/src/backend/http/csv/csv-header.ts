import { ProblemError, type ProblemFieldError } from "../problem-details";
import type { CsvRecord } from "./parse-csv-file";

/**
 * 検証した見出しで、データ行のセルを列名へ対応付ける。
 */
export interface CsvHeader<C extends string> {
  /**
   * データ行のセルを列名で対応付けて返す。
   * 見出しと列数が違う行は`null`を返す。
   */
  valuesOf(record: CsvRecord): Record<C, string> | null;
}

/**
 * 見出しの誤りのコード。
 */
type CsvHeaderErrorCode = "CSV_HEADER_DUPLICATED" | "CSV_HEADER_UNKNOWN" | "CSV_HEADER_MISSING";

/**
 * 見出しの誤りの、修正の説明。
 */
const HEADER_ERROR_MESSAGES: Record<CsvHeaderErrorCode, string> = {
  CSV_HEADER_DUPLICATED: "Remove the duplicated column from the header.",
  CSV_HEADER_UNKNOWN: "Remove the column that the operation does not define, or fix its name.",
  CSV_HEADER_MISSING: "Add the column to the header, even if its cells are blank.",
};

/**
 * 見出しが操作の列名をちょうど1回ずつ持つことを確かめ、列名でセルを対応付ける形にする。
 * 列の順序は問わない。
 * 重複・未定義・不足の列名は、`row: 1`と列名の入力エラーをまとめて`422 VALIDATION_FAILED`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#列名と入力値
 * @see ./csv-header.test.ts
 */
export function mapHeader<C extends string>(
  header: readonly string[],
  columns: readonly C[],
): CsvHeader<C> {
  const defined = new Set<string>(columns);
  const indexes = new Map<string, number>();
  const errors: ProblemFieldError[] = [];
  const reported = new Set<string>();
  header.forEach((name, index) => {
    if (!indexes.has(name)) {
      indexes.set(name, index);
      if (!defined.has(name)) errors.push(headerError(name, "CSV_HEADER_UNKNOWN"));
    } else if (!reported.has(name)) {
      reported.add(name);
      errors.push(headerError(name, "CSV_HEADER_DUPLICATED"));
    }
  });
  for (const column of columns) {
    if (!indexes.has(column)) errors.push(headerError(column, "CSV_HEADER_MISSING"));
  }
  if (errors.length > 0) throw new ProblemError("VALIDATION_FAILED", { errors });
  return {
    valuesOf: ({ cells }) => {
      if (cells.length !== header.length) return null;
      return Object.fromEntries(
        columns.map((column) => [column, cells[indexes.get(column)!]!]),
      ) as Record<C, string>;
    },
  };
}

// --------------------------------------------------

/**
 * 見出しの列名の誤りにする。
 */
function headerError(field: string, code: CsvHeaderErrorCode): ProblemFieldError {
  return { row: 1, field, code, message: HEADER_ERROR_MESSAGES[code] };
}
