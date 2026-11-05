import { describe, expect, it } from "vite-plus/test";

import { ProblemError } from "../problem-details";
import { parseCsvFile } from "./parse-csv-file";

/**
 * 文字列をUTF-8のバイト列にする。
 */
function bytesOf(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/**
 * 解析の誤りとして投げられた入力エラーを返す。
 */
function errorsOf(run: () => unknown): unknown[] {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ProblemError);
    const problem = error as ProblemError;
    expect(problem.code).toBe("VALIDATION_FAILED");
    return problem.extension.errors ?? [];
  }
  throw new Error("parseCsvFile did not throw.");
}

/**
 * ファイル全体の誤りの1件。
 */
function fileError(code: string) {
  return [{ field: "file", code, message: expect.any(String) }];
}

/**
 * CSVの解析を、Workersの実行環境でPapa Parseを使って確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ファイル形式と受付上限
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#確認する例
 */
describe("parseCsvFile", () => {
  it("見出しとデータ行を、見出しを1行目とする行番号とともに返す", () => {
    const parsed = parseCsvFile(bytesOf("name,amount\nあいう,1\nえお,2"), { maxRows: 10 });

    expect(parsed).toEqual({
      header: ["name", "amount"],
      records: [
        { row: 2, cells: ["あいう", "1"] },
        { row: 3, cells: ["えお", "2"] },
      ],
    });
  });

  it("先頭のBOMを除く", () => {
    const parsed = parseCsvFile(bytesOf("﻿name\nx"), { maxRows: 10 });

    expect(parsed.header).toEqual(["name"]);
  });

  it("UTF-8でないバイト列は CSV_ENCODING_INVALID とする", () => {
    const bytes = new Uint8Array([...bytesOf("name\n"), 0x82, 0xa0]);

    expect(errorsOf(() => parseCsvFile(bytes, { maxRows: 10 }))).toEqual(
      fileError("CSV_ENCODING_INVALID"),
    );
  });

  it.each([
    ["LF", "a,b\n1,2\n3,4"],
    ["CRLF", "a,b\r\n1,2\r\n3,4"],
    ["CR", "a,b\r1,2\r3,4"],
    ["混在", "a,b\r\n1,2\r3,4"],
  ])("改行の%sを同じ行に読む", (_, text) => {
    const parsed = parseCsvFile(bytesOf(text), { maxRows: 10 });

    expect(parsed.records).toEqual([
      { row: 2, cells: ["1", "2"] },
      { row: 3, cells: ["3", "4"] },
    ]);
  });

  it("引用符内の改行・カンマ・二重引用符を1つのセルとして読み、改行で行番号を増やさない", () => {
    const parsed = parseCsvFile(bytesOf('a,b\n"1\r\n2","x,""y"""\n3,4'), { maxRows: 10 });

    expect(parsed.records).toEqual([
      { row: 2, cells: ["1\n2", 'x,"y"'] },
      { row: 3, cells: ["3", "4"] },
    ]);
  });

  it.each([
    ["閉じていない引用符", 'a,b\n"1,2'],
    ["引用符の後の文字", 'a,b\n"1"x,2'],
  ])("%sは CSV_MALFORMED とする", (_, text) => {
    expect(errorsOf(() => parseCsvFile(bytesOf(text), { maxRows: 10 }))).toEqual(
      fileError("CSV_MALFORMED"),
    );
  });

  it("全セルが空の行を無視し、後の行の番号を詰めない", () => {
    const parsed = parseCsvFile(bytesOf("a,b,c\n1,2,3\n\n,,\n4,5,6\n"), { maxRows: 10 });

    expect(parsed.records).toEqual([
      { row: 2, cells: ["1", "2", "3"] },
      { row: 5, cells: ["4", "5", "6"] },
    ]);
  });

  it("空白だけのセルは空欄と区別して残す", () => {
    const parsed = parseCsvFile(bytesOf("a,b\n , "), { maxRows: 10 });

    expect(parsed.records).toEqual([{ row: 2, cells: [" ", " "] }]);
  });

  it.each([
    ["空のファイル", ""],
    ["見出しだけ", "a,b\n"],
    ["空の行だけ", "a,b\n,\n\n"],
  ])("%sは CSV_NO_DATA_ROWS とする", (_, text) => {
    expect(errorsOf(() => parseCsvFile(bytesOf(text), { maxRows: 10 }))).toEqual(
      fileError("CSV_NO_DATA_ROWS"),
    );
  });

  it("上限ちょうどの件数を受け付け、空の行を件数に含めない", () => {
    const parsed = parseCsvFile(bytesOf("a\n1\n\n2\n3\n"), { maxRows: 3 });

    expect(parsed.records.map(({ row }) => row)).toEqual([2, 4, 5]);
  });

  it("上限を超える件数は CSV_TOO_MANY_ROWS とする", () => {
    expect(errorsOf(() => parseCsvFile(bytesOf("a\n1\n2\n3\n4"), { maxRows: 3 }))).toEqual(
      fileError("CSV_TOO_MANY_ROWS"),
    );
  });

  it("1,000行を受け付け、1,001行を拒否する", () => {
    const rowsOf = (count: number) => `a\n${"1\n".repeat(count)}`;

    expect(parseCsvFile(bytesOf(rowsOf(1_000)), { maxRows: 1_000 }).records).toHaveLength(1_000);
    expect(errorsOf(() => parseCsvFile(bytesOf(rowsOf(1_001)), { maxRows: 1_000 }))).toEqual(
      fileError("CSV_TOO_MANY_ROWS"),
    );
  });

  it("列数が見出しと違う行も、そのまま返す", () => {
    const parsed = parseCsvFile(bytesOf("a,b\n1\n1,2,3"), { maxRows: 10 });

    expect(parsed.records).toEqual([
      { row: 2, cells: ["1"] },
      { row: 3, cells: ["1", "2", "3"] },
    ]);
  });
});
