import { describe, expect, it } from "vite-plus/test";

import { ProblemError } from "../problem-details";
import { mapHeader } from "./csv-header";

const COLUMNS = ["operation", "name", "amount"] as const;

/**
 * 見出しの誤りとして投げられた入力エラーを返す。
 */
function headerErrorsOf(header: string[]): unknown[] {
  try {
    mapHeader(header, COLUMNS);
  } catch (error) {
    expect(error).toBeInstanceOf(ProblemError);
    return (error as ProblemError).extension.errors ?? [];
  }
  throw new Error("mapHeader did not throw.");
}

/**
 * 見出しの1行目の誤り。
 */
function headerError(field: string, code: string) {
  return { row: 1, field, code, message: expect.any(String) };
}

/**
 * CSVの見出しを、列名で値を対応付ける形にすることを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#列名と入力値
 */
describe("mapHeader", () => {
  it("列の順序によらず、列名でセルを対応付ける", () => {
    const header = mapHeader(["amount", "operation", "name"], COLUMNS);

    expect(header.valuesOf({ row: 2, cells: ["1", "SAVE", "あ"] })).toEqual({
      operation: "SAVE",
      name: "あ",
      amount: "1",
    });
  });

  it("見出しと列数が違う行は null とする", () => {
    const header = mapHeader([...COLUMNS], COLUMNS);

    expect(header.valuesOf({ row: 2, cells: ["SAVE", "あ"] })).toBeNull();
    expect(header.valuesOf({ row: 3, cells: ["SAVE", "あ", "1", ""] })).toBeNull();
  });

  it("重複・未定義・不足の列名を、1行目の列名の誤りとしてまとめて返す", () => {
    expect(headerErrorsOf(["operation", "name", "name", "Amount"])).toEqual([
      headerError("name", "CSV_HEADER_DUPLICATED"),
      headerError("Amount", "CSV_HEADER_UNKNOWN"),
      headerError("amount", "CSV_HEADER_MISSING"),
    ]);
  });

  it("同じ列名を3回書いても、重複は1件とする", () => {
    expect(headerErrorsOf(["operation", "name", "amount", "name", "name"])).toEqual([
      headerError("name", "CSV_HEADER_DUPLICATED"),
    ]);
  });

  it("重複・未定義の列名の誤りは先頭の20件で打ち切り、後ろにある操作の列は不足としない", () => {
    const unknown = Array.from({ length: 30 }, (_, index) => `extra${index}`);

    expect(headerErrorsOf([...unknown, ...COLUMNS])).toEqual(
      unknown.slice(0, 20).map((name) => headerError(name, "CSV_HEADER_UNKNOWN")),
    );
  });
});
