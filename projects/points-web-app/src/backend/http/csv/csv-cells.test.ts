import type BigNumber from "bignumber.js";
import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";

import { formatAmount } from "../../domain/money/amount";
import { httpsUrlSchema } from "../../../shared/schemas/managed-target";
import { amountSchema, evaluationMonthSchema, positiveAmountSchema } from "../request-schemas";
import {
  booleanCell,
  componentsCell,
  optionalCell,
  relatedUrlUpdateCell,
  requiredCell,
  urlListCell,
} from "./csv-cells";
import { cellErrorOf } from "./csv-errors";

/**
 * 1列の行として検証し、成功なら出力を、失敗なら入力エラーを返す。
 */
function check(schema: v.GenericSchema<string, unknown>, cell: string) {
  const result = v.safeParse(v.object({ column: schema }), { column: cell });
  if (result.success) return { output: result.output.column };
  return { errors: result.issues.map((issue) => cellErrorOf(7, issue)) };
}

/**
 * 列`column`の入力エラーのコード。
 */
function codesOf(schema: v.GenericSchema<string, unknown>, cell: string): string[] | undefined {
  const { errors } = check(schema, cell);
  return errors?.map(({ code }) => code);
}

/**
 * CSVのセルの検証部品を、セルの文字列から確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#列名と入力値
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#確認する例
 */
describe("必須と任意", () => {
  it("必須のセルが空欄なら、行番号と列名を付けた REQUIRED とする", () => {
    expect(check(requiredCell(v.string()), "")).toEqual({
      errors: [{ row: 7, field: "column", code: "REQUIRED", message: expect.any(String) }],
    });
  });

  it("空白だけのセルは空欄と区別し、値として検証する", () => {
    expect(check(requiredCell(v.string()), " ")).toEqual({ output: " " });
    expect(codesOf(requiredCell(amountSchema), " ")).toEqual(["INVALID_AMOUNT"]);
    expect(codesOf(optionalCell(amountSchema), " ")).toEqual(["INVALID_AMOUNT"]);
  });

  it("任意のセルの空欄は値なしとし、値があれば検証する", () => {
    expect(check(optionalCell(v.picklist(["ACTIVE", "INACTIVE"])), "")).toEqual({
      output: undefined,
    });
    expect(check(optionalCell(v.picklist(["ACTIVE", "INACTIVE"])), "ACTIVE")).toEqual({
      output: "ACTIVE",
    });
    expect(codesOf(optionalCell(v.picklist(["ACTIVE", "INACTIVE"])), "active")).toEqual([
      "INVALID_TYPE",
    ]);
  });
});

describe("真偽値", () => {
  it("true と false だけを受け付ける", () => {
    expect(check(requiredCell(booleanCell), "true")).toEqual({ output: true });
    expect(check(requiredCell(booleanCell), "false")).toEqual({ output: false });
    expect(codesOf(requiredCell(booleanCell), "TRUE")).toEqual(["INVALID_TYPE"]);
    expect(codesOf(requiredCell(booleanCell), "1")).toEqual(["INVALID_TYPE"]);
  });
});

describe("金額", () => {
  it.each(["0", "-1", "0.0001", "123456789012345678901234567890.1234"])(
    "%s を十進数として受け付ける",
    (cell) => {
      const { output } = check(requiredCell(amountSchema), cell);

      expect(formatAmount(output as BigNumber)).toBe(cell);
    },
  );

  it.each([
    ["小数5桁", "0.00001"],
    ["整数部31桁", "1234567890123456789012345678901"],
    ["指数表記", "1e3"],
    ["Unicodeのマイナス", "−1"],
    ["全角数字", "１"],
    ["先頭の0", "01"],
    ["前後の空白", " 1"],
  ])("%sを拒否する", (_, cell) => {
    expect(codesOf(requiredCell(amountSchema), cell)).toEqual(["INVALID_AMOUNT"]);
  });

  it.each([
    ["0", ["AMOUNT_NOT_POSITIVE"]],
    ["-1", ["AMOUNT_NOT_POSITIVE"]],
    ["abc", ["INVALID_AMOUNT"]],
    ["１００", ["INVALID_AMOUNT"]],
  ])("正の金額の列の%sは、書式の誤りと正でない誤りを重ねずに拒否する", (cell, codes) => {
    expect(codesOf(requiredCell(positiveAmountSchema), cell)).toEqual(codes);
  });
});

describe("評価対象月", () => {
  it("UTCの年月 YYYY-MM だけを受け付ける", () => {
    expect(check(requiredCell(evaluationMonthSchema), "2026-11")).toEqual({ output: "2026-11" });
    expect(codesOf(requiredCell(evaluationMonthSchema), "2026/11")).toEqual(["REGEX"]);
    expect(codesOf(requiredCell(evaluationMonthSchema), "11/2026")).toEqual(["REGEX"]);
    expect(codesOf(requiredCell(evaluationMonthSchema), "2026-13")).toEqual(["REGEX"]);
  });
});

describe("複数URL", () => {
  it("カンマ区切りのURLを、前後の空白を除いて順に読む", () => {
    expect(
      check(requiredCell(urlListCell(5, httpsUrlSchema)), "https://a.example/x, https://b.example"),
    ).toEqual({
      output: ["https://a.example/x", "https://b.example"],
    });
  });

  it("URL内の %2C はそのまま保ち、自動で変換しない", () => {
    expect(
      check(requiredCell(urlListCell(5, httpsUrlSchema)), "https://a.example/?q=1%2C2"),
    ).toEqual({
      output: ["https://a.example/?q=1%2C2"],
    });
  });

  it("件数の上限を超えるURLを拒否する", () => {
    const urls = (count: number) =>
      Array.from({ length: count }, (_, index) => `https://a.example/${index}`).join(",");

    expect(check(requiredCell(urlListCell(5, httpsUrlSchema)), urls(5)).output).toHaveLength(5);
    expect(codesOf(requiredCell(urlListCell(5, httpsUrlSchema)), urls(6))).toEqual(["MAX_LENGTH"]);
  });

  it("URLでない要素や空の要素は、列名の入力エラーとする", () => {
    const { errors } = check(requiredCell(urlListCell(5, httpsUrlSchema)), "https://a.example,,x");

    expect(errors?.length).toBeGreaterThan(0);
    for (const error of errors ?? []) {
      expect(error).toEqual({
        row: 7,
        field: "column",
        code: expect.any(String),
        message: expect.any(String),
      });
    }
  });

  it("HTTPSでないURLを拒否する", () => {
    expect(codesOf(requiredCell(urlListCell(5, httpsUrlSchema)), "http://a.example")).toEqual([
      "CHECK",
    ]);
  });
});

describe("関連URLの更新", () => {
  it("空欄は現在値の維持、[] は全削除、URLの指定は置き換えとする", () => {
    expect(check(relatedUrlUpdateCell, "")).toEqual({ output: undefined });
    expect(check(relatedUrlUpdateCell, "[]")).toEqual({ output: [] });
    expect(check(relatedUrlUpdateCell, "https://a.example,https://b.example")).toEqual({
      output: ["https://a.example", "https://b.example"],
    });
  });

  it("20件を受け付け、21件を拒否する", () => {
    const urls = (count: number) =>
      Array.from({ length: count }, (_, index) => `https://a.example/${index}`).join(",");

    expect(check(relatedUrlUpdateCell, urls(20)).output).toHaveLength(20);
    expect(codesOf(relatedUrlUpdateCell, urls(21))).toEqual(["MAX_LENGTH"]);
  });
});

describe("パッケージの構成", () => {
  it("種類:ID:割合 をカンマ区切りで、記載順に読む", () => {
    expect(check(requiredCell(componentsCell), "AXIS:axis_1:1, PACKAGE:pkg_1:3")).toEqual({
      output: [
        { type: "AXIS", id: "axis_1", weight: 1 },
        { type: "PACKAGE", id: "pkg_1", weight: 3 },
      ],
    });
  });

  it.each([
    ["未定義の種類", "USER:u_1:1"],
    ["IDの欠落", "AXIS::1"],
    ["0の割合", "AXIS:axis_1:0"],
    ["小数の割合", "AXIS:axis_1:1.5"],
    ["安全整数を超える割合", "AXIS:axis_1:9007199254740992"],
    ["区切りの過不足", "AXIS:axis_1"],
    ["余分な区切り", "AXIS:axis:1:2"],
  ])("%sを、列名の入力エラーとする", (_, cell) => {
    const { errors } = check(requiredCell(componentsCell), cell);

    expect(errors).toEqual([
      expect.objectContaining({ row: 7, field: "column", code: expect.any(String) }),
    ]);
  });

  it("1,000件を受け付け、1,001件を拒否する", () => {
    const components = (count: number) =>
      Array.from({ length: count }, (_, index) => `AXIS:axis_${index}:1`).join(",");

    expect(check(requiredCell(componentsCell), components(1_000)).output).toHaveLength(1_000);
    expect(codesOf(requiredCell(componentsCell), components(1_001))).toEqual(["MAX_LENGTH"]);
  });
});
