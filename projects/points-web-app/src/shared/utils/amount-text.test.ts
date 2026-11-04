import { describe, expect, it } from "vite-plus/test";

import { findAmountTextIssue, normalizeAmountText } from "./amount-text";

/**
 * 金額の十進数文字列の書式・桁数の判定と、保存・送受信に使う正規化を確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#金額表現
 */
describe("findAmountTextIssue", () => {
  it.each([
    "1",
    "0.5",
    "1234.5000",
    "0.0001",
    "-1.25",
    "-0",
    "-0.0000",
    "123456789012345678901234567890.1234",
    "-123456789012345678901234567890.1234",
  ])("%s は書式と桁数を満たす", (text) => {
    expect(findAmountTextIssue(text)).toBeNull();
  });

  it.each([
    "01",
    ".5",
    "1.",
    "+1",
    "1,000",
    "１",
    "1e3",
    "−1",
    " 1",
    "1 ",
    "NaN",
    "Infinity",
    "-",
    "",
  ])("%j は書式の誤りとする", (text) => {
    expect(findAmountTextIssue(text)).toBe("INVALID_FORMAT");
  });

  it("小数部5桁は、丸めずに小数部の桁数超過とする", () => {
    expect(findAmountTextIssue("1.00000")).toBe("TOO_MANY_FRACTION_DIGITS");
  });

  it.each(["1000000000000000000000000000000", "-1000000000000000000000000000000"])(
    "整数部31桁の %s は、正負とも整数部の桁数超過とする",
    (text) => {
      expect(findAmountTextIssue(text)).toBe("TOO_MANY_INTEGER_DIGITS");
    },
  );
});

describe("normalizeAmountText", () => {
  it.each([
    ["1234.5000", "1234.5"],
    ["0.0001", "0.0001"],
    ["-1.2500", "-1.25"],
    ["-0.0000", "0"],
    ["-0", "0"],
    ["900719925474.0991", "900719925474.0991"],
    ["10", "10"],
    ["1.0", "1"],
  ])("%s を %s にそろえる", (text, normalized) => {
    expect(normalizeAmountText(text)).toBe(normalized);
  });
});
