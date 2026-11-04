import { describe, expect, it } from "vite-plus/test";

import { formatAmountForDisplay } from "./amount-display";

/**
 * 金額の十進数文字列を、全桁を保ったまま3桁区切りで表示する形にすることを確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#金額表現
 */
describe("formatAmountForDisplay", () => {
  it.each([
    ["1234.5", "1,234.5"],
    ["0.0001", "0.0001"],
    ["-1.25", "-1.25"],
    ["0", "0"],
    ["-0", "0"],
    ["900719925474.0991", "900,719,925,474.0991"],
    ["123456789012345678901234567890.1234", "123,456,789,012,345,678,901,234,567,890.1234"],
    ["-123456789012345678901234567890.1234", "-123,456,789,012,345,678,901,234,567,890.1234"],
  ])("%s を %s と表示する", (amount, expected) => {
    expect(formatAmountForDisplay(amount)).toBe(expected);
  });
});
