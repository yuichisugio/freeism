import { describe, expect, it } from "vite-plus/test";

import { formatDateTime, formatPercent } from "./format";

/**
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#csvファイル日時
 */
describe("日時の表示", () => {
  it("UTCの年・月・日・時・分を24時間制で表示し、UTCと明記する", () => {
    expect(formatDateTime("2026-11-06T15:04:59.999Z")).toBe("2026/11/06 15:04 UTC");
  });

  it("UTCの0時を24時ではなく0時と表示する", () => {
    expect(formatDateTime("2026-01-01T00:00:00Z")).toBe("2026/01/01 00:00 UTC");
  });
});

/**
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#パッケージのプロフィール画面
 */
describe("割合の百分率の表示", () => {
  it("小数4桁で割り切れる割合は、そのまま表示する", () => {
    expect(formatPercent("1", "8", "ja")).toBe("12.5%");
    expect(formatPercent("3", "3", "en")).toBe("100%");
  });

  it("小数4桁へ四捨五入した割合には、表示言語の「約」を付ける", () => {
    expect(formatPercent("1", "3", "ja")).toBe("約33.3333%");
    expect(formatPercent("2", "3", "en")).toBe("≈66.6667%");
  });

  it("日英で同じ数値の書式を使い、3桁ごとに区切る", () => {
    expect(formatPercent("12345", "1", "ja")).toBe("1,234,500%");
    expect(formatPercent("12345", "1", "en")).toBe("1,234,500%");
  });
});
