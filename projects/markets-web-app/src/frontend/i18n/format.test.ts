import { describe, expect, it } from "vite-plus/test";

import { formatDateTime, formatNumber } from "./format.ts";

describe("formatNumber", () => {
  it.each([
    ["1234.5", "1,234.5"],
    ["900719925474.0991", "900,719,925,474.0991"],
    ["0.0001", "0.0001"],
    ["-0", "0"],
  ])("金額%sを、全桁を保って%sと表示する", (amount, expected) => {
    expect(formatNumber(amount)).toBe(expected);
  });
});

describe("formatDateTime", () => {
  it("現地時刻と、同じ日のUTCの時刻を並べる", () => {
    expect(formatDateTime("2026-12-23T10:00:00Z")).toEqual({
      local: "2026/12/23 19:00",
      utc: "10:00 UTC",
    });
  });

  it("UTCの日付が違えば、UTCにも日付を付ける", () => {
    expect(formatDateTime("2026-12-22T23:05:00Z")).toEqual({
      local: "2026/12/23 08:05",
      utc: "2026/12/22 23:05 UTC",
    });
  });
});
