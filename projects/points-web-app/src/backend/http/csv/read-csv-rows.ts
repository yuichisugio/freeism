import * as v from "valibot";

import type { ProblemFieldError } from "../../../shared/contracts/problem-details";
import type { CsvRow } from "../../usecases/csv-imports/csv-import";
import { ProblemError } from "../problem-details";
import { mapHeader } from "./csv-header";
import { cellErrorOf } from "./csv-errors";
import { parseCsvFile } from "./parse-csv-file";

/**
 * 操作ごとのCSVの読み取り方。
 * `columns`は見出しに必要な列名、`rowSchema`は列名をキーとするセルの文字列を行の入力へ変える検証とする。
 */
export interface CsvRowSpec<C extends string, T> {
  maxRows: number;
  columns: readonly C[];
  rowSchema: v.GenericSchema<Record<C, string>, T>;
}

/**
 * CSVファイルを解析し、見出しと各行の値を検証して、行番号付きの入力にする。
 * ファイル全体と見出しの誤りは、それだけを返す。
 * 見出しが正しければ全行を検査し、列数の違う行と値の誤りを、行番号と列名を付けてまとめて`422 VALIDATION_FAILED`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#列名と入力値
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#検証確認確定
 * @see ./read-csv-rows.worker.test.ts
 */
export function readCsvRows<C extends string, T>(
  bytes: Uint8Array,
  { maxRows, columns, rowSchema }: CsvRowSpec<C, T>,
): CsvRow<T>[] {
  const { header, records } = parseCsvFile(bytes, { maxRows });
  const columnsOf = mapHeader(header, columns);
  const rows: CsvRow<T>[] = [];
  const errors: ProblemFieldError[] = [];
  for (const record of records) {
    const values = columnsOf.valuesOf(record);
    if (values === null) {
      errors.push({
        row: record.row,
        code: "CSV_COLUMN_COUNT_MISMATCH",
        message: "Make the number of cells in this row match the header.",
      });
      continue;
    }
    const result = v.safeParse(rowSchema, values);
    if (result.success) rows.push({ row: record.row, input: result.output });
    else errors.push(...result.issues.map((issue) => cellErrorOf(record.row, issue)));
  }
  if (errors.length > 0) throw new ProblemError("VALIDATION_FAILED", { errors });
  return rows;
}
