import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";

import { ProblemError } from "../problem-details";
import { amountSchema } from "../request-schemas";
import { optionalCell, requiredCell } from "./csv-cells";
import { readCsvRows } from "./read-csv-rows";

const SPEC = {
  maxRows: 10,
  columns: ["name", "amount", "memo"] as const,
  rowSchema: v.object({
    name: requiredCell(v.string()),
    amount: requiredCell(amountSchema),
    memo: optionalCell(v.pipe(v.string(), v.maxLength(3))),
  }),
};

/**
 * 文字列をUTF-8のバイト列にする。
 */
function bytesOf(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/**
 * 読み取りの誤りとして投げられた入力エラーを返す。
 */
function errorsOf(text: string): unknown[] {
  try {
    readCsvRows(bytesOf(text), SPEC);
  } catch (error) {
    expect(error).toBeInstanceOf(ProblemError);
    expect((error as ProblemError).code).toBe("VALIDATION_FAILED");
    return (error as ProblemError).extension.errors ?? [];
  }
  throw new Error("readCsvRows did not throw.");
}

/**
 * CSVファイルを、見出しと列の検証を通した行の入力にすることを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#列名と入力値
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#検証確認確定
 */
describe("readCsvRows", () => {
  it("列名で対応付けて検証した値を、行番号とともに返す", () => {
    const rows = readCsvRows(bytesOf("memo,amount,name\n,1,あ\n\nmm,-2.5,い"), SPEC);

    expect(rows.map(({ row, input }) => ({ row, ...input, amount: String(input.amount) }))).toEqual(
      [
        { row: 2, name: "あ", amount: "1", memo: undefined },
        { row: 4, name: "い", amount: "-2.5", memo: "mm" },
      ],
    );
  });

  it("見出しの誤りがあれば、データ行を検証せずに見出しの誤りだけを返す", () => {
    expect(errorsOf("name,amount\nあ,x")).toEqual([
      { row: 1, field: "memo", code: "CSV_HEADER_MISSING", message: expect.any(String) },
    ]);
  });

  it("列数の違う行と値の誤りを、全行についてまとめて返す", () => {
    expect(errorsOf("name,amount,memo\nあ,1\n,x,long\nい,1,,\nう,2,")).toEqual([
      { row: 2, code: "CSV_COLUMN_COUNT_MISMATCH", message: expect.any(String) },
      { row: 3, field: "name", code: "REQUIRED", message: expect.any(String) },
      { row: 3, field: "amount", code: "INVALID_AMOUNT", message: expect.any(String) },
      { row: 3, field: "memo", code: "MAX_LENGTH", message: expect.any(String) },
      { row: 4, code: "CSV_COLUMN_COUNT_MISMATCH", message: expect.any(String) },
    ]);
  });

  it("ファイル全体の誤りは、列を検証する前に返す", () => {
    expect(errorsOf("name,amount,memo\n")).toEqual([
      { field: "file", code: "CSV_NO_DATA_ROWS", message: expect.any(String) },
    ]);
  });
});
