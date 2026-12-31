/** @see ./period.ts */
import { parseArgs } from "node:util";
import { describe, expect, it } from "vite-plus/test";

import { CommandError } from "./command.ts";
import { nextMonth, parsePeriod, periodOptions, resolveRange, toUtc } from "./period.ts";

const now = new Date("2026-12-31T23:59:59Z");
const command = "node src/infra/zenn/fetch.ts --all";

describe("toUtc", () => {
  it("秒までのUTCにする", () => {
    expect(toUtc("2026-12-01T08:59:59.999+09:00")).toBe("2026-11-30T23:59:59Z");
  });
});

describe("nextMonth", () => {
  it("次の月を返し、年をまたぐ", () => {
    expect(nextMonth("2026-01")).toBe("2026-02");
    expect(nextMonth("2026-12")).toBe("2027-01");
  });
});

describe("resolveRange", () => {
  it("両端の月を含む時刻の範囲にする", () => {
    expect(
      resolveRange({ all: false, from: "2026-10", to: "2026-11" }, "2026-11", command),
    ).toEqual({ since: "2026-10-01T00:00:00Z", until: "2026-12-01T00:00:00Z" });
  });

  it("全期間は、足りている最後の月までにする", () => {
    expect(resolveRange({ all: true }, "2026-11", command)).toEqual({
      since: "",
      until: "2026-12-01T00:00:00Z",
    });
  });

  it("足りない月と、取得のコマンドを表示する", () => {
    expect(() =>
      resolveRange({ all: false, from: "2026-10", to: "2026-12" }, "2026-10", command),
    ).toThrow(/2026-11、2026-12[\s\S]*fetch\.ts/);
    expect(() => resolveRange({ all: true }, undefined, command)).toThrow(/fetch\.ts/);
  });

  it("足りない月は、指定した期間の中だけを表示する", () => {
    expect(() =>
      resolveRange({ all: false, from: "2026-10", to: "2026-11" }, "2026-08", command),
    ).toThrow(/: 2026-10、2026-11\n/);
    expect(() =>
      resolveRange({ all: false, from: "2026-10", to: "2026-11" }, undefined, command),
    ).toThrow(/: 2026-10、2026-11\n/);
  });
});

describe("parsePeriod", () => {
  it("3つの書き方を読む", () => {
    expect(parsePeriod({ month: "2026-11" }, now)).toEqual({
      all: false,
      from: "2026-11",
      to: "2026-11",
    });
    expect(parsePeriod({ from: "2026-01", to: "2026-11" }, now)).toEqual({
      all: false,
      from: "2026-01",
      to: "2026-11",
    });
    expect(parsePeriod({ all: true }, now)).toEqual({ all: true });
  });

  it("periodOptionsをparseArgsに展開して使える", () => {
    const { values } = parseArgs({
      args: ["--from", "2026-01", "--to", "2026-11"],
      options: { ...periodOptions },
    });
    expect(parsePeriod(values, now)).toEqual({ all: false, from: "2026-01", to: "2026-11" });
  });

  it.each([
    {},
    { month: "2026-11", all: true },
    { month: "2026-11", from: "2026-01", to: "2026-11" },
    { from: "2026-01" },
    { to: "2026-11" },
    { from: "2026-11", to: "2026-01" },
    { month: "2026-13" },
    { month: "2026-1" },
    { month: "2026-12" }, // 終わっていない月
    { from: "2026-01", to: "2026-12" },
  ])("使えない期間はエラーにする: %o", (values) => {
    expect(() => parsePeriod(values, now)).toThrow(CommandError);
  });
});
