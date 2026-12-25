import type { ProblemFieldError } from "../../../shared/contracts/problem-details";
import { ProblemError } from "../problem-details";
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
 * 重複・未定義の列名の誤りを返す上限の件数。
 * 細かい列名を大量に並べた見出しで、誤りの配列と応答がWorkerのメモリを使い切らないようにする。
 */
const MAX_HEADER_NAME_ERRORS = 20;

/**
 * 見出しが操作の列名をちょうど1回ずつ持つことを確かめ、列名でセルを対応付ける形にする。
 * 列の順序は問わない。
 * 重複・未定義・不足の列名は、`row: 1`と列名の入力エラーをまとめて`422 VALIDATION_FAILED`とする。
 * 重複・未定義の列名の誤りは、先頭から`MAX_HEADER_NAME_ERRORS`件で打ち切る。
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
  for (const [index, name] of header.entries()) {
    if (errors.length >= MAX_HEADER_NAME_ERRORS) break;
    if (!indexes.has(name)) {
      indexes.set(name, index);
      if (!defined.has(name)) errors.push(headerError(name, "CSV_HEADER_UNKNOWN"));
    } else if (!reported.has(name)) {
      reported.add(name);
      errors.push(headerError(name, "CSV_HEADER_DUPLICATED"));
    }
  }
  // 打ち切った後ろの列も見るため、不足は見出しの全体から探す。
  for (const column of columns) {
    if (!header.includes(column)) errors.push(headerError(column, "CSV_HEADER_MISSING"));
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
