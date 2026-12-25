import { describe, expect, it } from "vite-plus/test";

import { AMOUNT_TEXT_REGEX, findAmountTextIssue } from "./amount-text";

/**
 * 書式と桁数を満たす金額の文字列の例。
 */
const VALID_TEXTS = [
  "1",
  "0.5",
  "1234.5000",
  "0.0001",
  "-1.25",
  "-0",
  "-0.0000",
  "123456789012345678901234567890.1234",
  "-123456789012345678901234567890.1234",
];

/**
 * 書式の誤りの金額の文字列の例。
 */
const INVALID_FORMAT_TEXTS = [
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
];

/**
 * 桁数を超えた金額の文字列の例。
 */
const TOO_MANY_DIGITS_TEXTS = [
  "1.00000",
  "1000000000000000000000000000000",
  "-1000000000000000000000000000000",
];

/**
 * 金額の十進数文字列の書式・桁数の判定を確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#金額表現
 */
describe("findAmountTextIssue", () => {
  it.each(VALID_TEXTS)("%s は書式と桁数を満たす", (text) => {
    expect(findAmountTextIssue(text)).toBeNull();
  });

  it.each(INVALID_FORMAT_TEXTS)("%j は書式の誤りとする", (text) => {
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

/**
 * 金額の書式と桁数の正規表現が、`findAmountTextIssue()`の判定と一致することを確かめる。
 */
describe("AMOUNT_TEXT_REGEX", () => {
  it("書式と桁数を満たす文字列だけに一致する", () => {
    const texts = [...VALID_TEXTS, ...INVALID_FORMAT_TEXTS, ...TOO_MANY_DIGITS_TEXTS];

    expect(texts.map((text) => [text, AMOUNT_TEXT_REGEX.test(text)])).toEqual(
      texts.map((text) => [text, findAmountTextIssue(text) === null]),
    );
  });
});
