import BigNumber from "bignumber.js";
import { describe, expect, it } from "vite-plus/test";

import { formatAmount, isAmountWithinLimit, normalizeAmount } from "./amount.ts";

describe("normalizeAmount", () => {
  it.each([
    ["1234.5000", "1234.5"],
    ["0.0001", "0.0001"],
    ["1.25", "1.25"],
    ["-0", "0"],
    ["-0.0000", "0"],
    ["900719925474.0991", "900719925474.0991"],
    ["900719925474.0992", "900719925474.0992"],
    ["100000000000000000000000000000", "100000000000000000000000000000"],
  ])("%s を保存・送受信の形 %s にそろえる", (input, expected) => {
    expect(normalizeAmount(input)).toBe(expected);
  });
});

describe("isAmountWithinLimit", () => {
  it("整数部が30桁までの金額を認める", () => {
    expect(isAmountWithinLimit(new BigNumber("999999999999999999999999999999.9999"))).toBe(true);
  });

  it("整数部が31桁になった金額を認めない", () => {
    expect(isAmountWithinLimit(new BigNumber("1000000000000000000000000000000"))).toBe(false);
  });
});

describe("formatAmount", () => {
  it.each([
    ["1234.5", "1,234.5"],
    ["0.0001", "0.0001"],
    ["0", "0"],
    ["900719925474.0991", "900,719,925,474.0991"],
    ["-3.25", "-3.25"],
  ])("%s を日本語・英語とも %s と表示する", (amount, expected) => {
    expect(formatAmount(amount, "ja")).toBe(expected);
    expect(formatAmount(amount, "en")).toBe(expected);
  });
});
