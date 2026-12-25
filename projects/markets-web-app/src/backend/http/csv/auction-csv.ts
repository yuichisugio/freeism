import Papa from "papaparse";
import * as v from "valibot";

import type { InputError } from "../../../shared/contracts/problem-details.ts";
import { auctionFieldSchemas, auctionInputSchema } from "../../../shared/schemas/auction.ts";
import { type AuctionImportRow, mergeCellErrors } from "../../usecases/auction-import.ts";
import { MAX_POINTS_ITEMS } from "../../usecases/point-terms.ts";
import { describeInputError, toInputErrors } from "../input-errors.ts";
import { ApiError } from "../problem-details.ts";

/** 1つのCSVで作成できるオークションの、空行を除いた行数の上限。 */
const MAX_DATA_ROWS = 1_000;

type Column = keyof typeof auctionFieldSchemas;
type Cells = Partial<Record<string, string>>;
type CsvError = Omit<InputError, "message">;

const COLUMNS: ReadonlySet<string> = new Set(Object.keys(auctionFieldSchemas));

/** 列そのものを省けない項目。入札ポイントの2つの列は、どちらか1つがあればよい。 */
const REQUIRED_COLUMNS: readonly Column[] = [
  "title",
  "pointsConnectionId",
  "quantity",
  "startsAt",
  "endsAt",
];

/**
 * 出品のCSVを解析し、行番号を付けた出品の入力にする。
 * 誤りがあれば、全行の書式の誤りをまとめて、入力の誤りとして投げる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csv出品
 */
export function parseAuctionCsv(content: BufferSource): AuctionImportRow[] {
  const { data, errors: syntaxErrors } = Papa.parse<string[]>(decodeUtf8(content), {
    delimiter: ",",
  });
  if (syntaxErrors.length > 0) throw createFileError("CSV_MALFORMED");

  // 空行を除いても行番号を詰めないように、先に番号を付ける。
  const [header = [], ...dataRows] = data;
  const rows = dataRows
    .map((cells, index) => ({ row: index + 2, cells }))
    .filter(({ cells }) => cells.some((cell) => cell !== ""));
  if (rows.length === 0) throw createFileError("CSV_NO_DATA_ROWS");
  if (rows.length > MAX_DATA_ROWS) throw createFileError("CSV_TOO_MANY_ROWS");

  const errors = findHeaderErrors(header);
  const wrongColumns = new Set(errors.map(({ field }) => field));
  const parsedRows: AuctionImportRow[] = [];
  for (const { row, cells } of rows) {
    if (cells.length !== header.length) {
      errors.push({ row, code: "CSV_COLUMN_COUNT_MISMATCH" });
      continue;
    }
    const result = v.safeParse(
      auctionInputSchema,
      toAuctionFields(Object.fromEntries(header.map((column, index) => [column, cells[index]]))),
    );
    if (result.success) {
      parsedRows.push({ row, input: result.output });
    } else {
      // 列名の誤りから生じた誤りは、見出しの誤りだけで示す。
      errors.push(
        ...toRowErrors(row, result.issues).filter(({ field }) => !wrongColumns.has(field)),
      );
    }
  }
  if (errors.length > 0) throw createCsvError(errors);
  return parsedRows;
}

// --------------------------------------------------

/** BOMを除いて文字列にする。 */
function decodeUtf8(content: BufferSource): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(content);
  } catch {
    throw createFileError("CSV_ENCODING_INVALID");
  }
}

function findHeaderErrors(header: readonly string[]): CsvError[] {
  const names = new Set(header);
  const errors: CsvError[] = [];
  for (const field of names) {
    if (!COLUMNS.has(field)) {
      errors.push({ row: 1, field, code: "CSV_HEADER_UNKNOWN" });
    } else if (header.indexOf(field) !== header.lastIndexOf(field)) {
      errors.push({ row: 1, field, code: "CSV_HEADER_DUPLICATED" });
    }
  }
  const missing = REQUIRED_COLUMNS.filter((column) => !names.has(column));
  if (!names.has("pointPackages") && !names.has("evaluationCriteria")) {
    missing.push("pointPackages");
  }
  return [
    ...errors,
    ...missing.map((field) => ({ row: 1, field, code: "CSV_HEADER_MISSING" as const })),
  ];
}

/**
 * 1行のセルを、出品のAPIの本文と同じ形にする。
 * 空のセルは、値がないものとする。
 * 形を変えられないセルは文字列のまま残し、共通の検証で誤りにする。
 */
function toAuctionFields(cells: Cells): Record<Column, unknown> {
  const read = (column: Column) => cells[column] || undefined;
  const pointPackages = splitSelections(read("pointPackages"));
  const evaluationCriteria = splitSelections(read("evaluationCriteria"));
  const isOnlyItem = pointPackages.length + evaluationCriteria.length === 1;
  return {
    title: read("title"),
    description: read("description"),
    externalUrls: splitUrls(read("externalUrls")),
    pointsConnectionId: read("pointsConnectionId"),
    pointPackages: pointPackages.map((selection) =>
      toSelection(selection, "pointPackageId", isOnlyItem),
    ),
    evaluationCriteria: evaluationCriteria.map((selection) =>
      toSelection(selection, "evaluationCriterionId", isOnlyItem),
    ),
    quantity: toInteger(read("quantity")),
    startsAt: read("startsAt"),
    endsAt: read("endsAt"),
    buyNowPrice: read("buyNowPrice"),
    extensionThresholdSeconds: toInteger(read("extensionThresholdSeconds")),
    extensionDurationSeconds: toInteger(read("extensionDurationSeconds")),
    maxExtensions: toInteger(read("maxExtensions")),
  };
}

/**
 * 半角スペースで並べたURLを分ける。
 * ほかの記号で区切ると、記号の付いた別のURLとして読めてしまうため、分けずに書式の誤りとする。
 */
function splitUrls(cell: string | undefined): string | string[] | undefined {
  return cell && /[;,|、\u3000] *https?:\/\//i.test(cell) ? cell : cell?.split(" ");
}

/**
 * `;`で並べた品目を分ける。
 * 要求全体で使える品目の数を超えた分は、読まなくても必ず誤りになるため捨てる。
 */
function splitSelections(cell: string | undefined): string[] {
  return cell?.split(";", MAX_POINTS_ITEMS + 1) ?? [];
}

/** `ID:重み`を読む。重みは、品目が1つだけの場合に限り省ける。 */
function toSelection(
  selection: string,
  idField: "pointPackageId" | "evaluationCriterionId",
  isOnlyItem: boolean,
) {
  const match = /^([^\s:]+)(?::([^:]+))?$/.exec(selection);
  if (!match) return selection;
  const [, id, weight = isOnlyItem ? "1" : null] = match;
  return { [idField]: id, weight: toInteger(weight) };
}

/** 整数の書式のセルだけを数にする。 */
function toInteger<Cell extends string | null | undefined>(cell: Cell): number | Cell {
  return cell && /^(?:0|-?[1-9][0-9]*)$/.test(cell) ? Number(cell) : cell;
}

/** 1行の検証の誤りを、列ごとの誤りにする。 */
function toRowErrors(
  row: number,
  issues: readonly v.InferIssue<typeof auctionInputSchema>[],
): CsvError[] {
  return mergeCellErrors(
    toInputErrors(issues).map(({ field, code }) => ({
      row,
      // 1つのセルに並べた値の誤りも、列の誤りとする。
      field: field!.split(".", 1)[0]!,
      // セルはすべて文字列のため、型の誤りは、書式の誤りに当たる。
      code: code === "INVALID_TYPE" ? "INVALID_FORMAT" : code,
    })),
  );
}

function createFileError(code: CsvError["code"]): ApiError {
  return createCsvError([{ field: "file", code }]);
}

function createCsvError(errors: readonly CsvError[]): ApiError {
  return new ApiError("VALIDATION_FAILED", { errors: errors.map(describeInputError) });
}
