import { describe, expect, it } from "vite-plus/test";

import { findAmountTextIssue } from "./amount-text";

/**
 * 金額の十進数文字列の書式・桁数の判定を確かめる。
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
