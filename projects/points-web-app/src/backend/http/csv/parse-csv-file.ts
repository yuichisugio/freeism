import Papa from "papaparse";

import { ProblemError } from "../problem-details";

/**
 * CSVのデータ行の1件。
 * `row`は見出しを1行目とする解析後の行番号で、セル内の改行で増やさず、無視した空の行で詰めない。
 */
export interface CsvRecord {
  row: number;
  cells: string[];
}

/**
 * 解析したCSVの見出しとデータ行。
 * データ行は、全セルが空の行を除いたものとする。
 */
export interface ParsedCsvFile {
  header: string[];
  records: CsvRecord[];
}

/**
 * ファイル全体の誤りのコード。
 */
type CsvFileErrorCode =
  | "CSV_ENCODING_INVALID"
  | "CSV_MALFORMED"
  | "CSV_NO_DATA_ROWS"
  | "CSV_TOO_MANY_ROWS";

/**
 * ファイル全体の誤りの、修正の説明。
 */
const FILE_ERROR_MESSAGES: Record<CsvFileErrorCode, string> = {
  CSV_ENCODING_INVALID: "Save the file as UTF-8 CSV.",
  CSV_MALFORMED:
    "Fix the quotes so that each quoted cell is closed and followed by a comma or line break.",
  CSV_NO_DATA_ROWS: "Add at least one data row below the header.",
  CSV_TOO_MANY_ROWS: "Reduce the number of data rows to within the limit.",
};

/**
 * CSVファイルのバイト列を、見出しとデータ行に解析する。
 * UTF-8として厳密に読み（先頭のBOMは除く）、改行のCRLF・CRをLFへそろえてから、RFC 4180の引用と区切りでPapa Parseに解析させる。
 * 見出しより後の全セルが空の行は無視し、件数に含めない。
 * 解析できない・データ行がない・上限`maxRows`を超えるファイルは、`field: "file"`の入力エラーで`422 VALIDATION_FAILED`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ファイル形式と受付上限
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#列名と入力値
 * @see ./parse-csv-file.worker.test.ts
 */
export function parseCsvFile(bytes: Uint8Array, { maxRows }: { maxRows: number }): ParsedCsvFile {
  const text = decodeUtf8(bytes).replace(/\r\n?/g, "\n");
  const parsed = Papa.parse<string[]>(text, {
    delimiter: ",",
    newline: "\n",
    header: false,
    dynamicTyping: false,
    skipEmptyLines: false,
  });
  if (parsed.errors.length > 0) throw fileError("CSV_MALFORMED");
  const [header, ...lines] = parsed.data;
  const records = lines
    .map((cells, index): CsvRecord => ({ row: index + 2, cells }))
    .filter(({ cells }) => cells.some((cell) => cell !== ""));
  if (header === undefined || records.length === 0) throw fileError("CSV_NO_DATA_ROWS");
  if (records.length > maxRows) throw fileError("CSV_TOO_MANY_ROWS");
  return { header, records };
}

// --------------------------------------------------

/**
 * バイト列をUTF-8として読む。
 * 不正なバイト列は置き換えずに拒否する。
 */
function decodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw fileError("CSV_ENCODING_INVALID");
  }
}

/**
 * ファイル全体の誤りを、行番号を持たない入力エラーにする。
 */
function fileError(code: CsvFileErrorCode): ProblemError {
  return new ProblemError("VALIDATION_FAILED", {
    errors: [{ field: "file", code, message: FILE_ERROR_MESSAGES[code] }],
  });
}
