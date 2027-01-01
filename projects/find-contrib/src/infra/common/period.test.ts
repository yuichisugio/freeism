/** @see ./period.ts */
import { parseArgs } from "node:util";
import { describe, expect, it } from "vite-plus/test";

import { CommandError } from "./command.ts";
import {
  type Coverage,
  daysInMonths,
  formatMonths,
  monthsBetween,
  nextMonth,
  parsePeriod,
  parseRefresh,
  type Period,
  periodArguments,
  periodOptions,
  resolveRange,
  toUtc,
} from "./period.ts";

const now = new Date("2026-12-31T23:59:59Z");
const command = "node src/infra/zenn/fetch.ts --all";

/** fromからtoまでの期間を作る。 */
const months = (from: string, to = from): Period => ({ all: false, from, to });

/** 指定した月だけが終わっている状態を作る。 */
function finishedMonths(...finished: string[]): Coverage {
  return {
    all: finished.length === 0 ? undefined : { from: finished[0]!, to: finished.at(-1)! },
    missing: (from, to) => monthsBetween(from, to).filter((month) => !finished.includes(month)),
  };
}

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

describe("monthsBetween", () => {
  it("両端を含む月を、年をまたいで返す", () => {
    expect(monthsBetween("2026-11", "2027-01")).toEqual(["2026-11", "2026-12", "2027-01"]);
    expect(monthsBetween("2026-11", "2026-10")).toEqual([]);
  });
});

describe("daysInMonths", () => {
  it("最初の月の1日から、最後の月の末日までを返す", () => {
    const days = daysInMonths("2026-11", "2027-02");
    expect(days).toHaveLength(30 + 31 + 31 + 28);
    expect([days[0], days.at(-1)]).toEqual(["2026-11-01", "2027-02-28"]);
  });
});

describe("formatMonths", () => {
  it("3か月以上続く月だけを、最初と最後にまとめる", () => {
    expect(formatMonths(["2011-09", "2011-10", "2011-11", "2012-01"])).toBe(
      "2011-09〜2011-11、2012-01",
    );
    expect(formatMonths(["2026-12", "2027-01"])).toBe("2026-12、2027-01");
  });
});

describe("periodArguments", () => {
  it.each<[Period, string]>([
    [{ all: true }, "--all"],
    [months("2026-11"), "--month 2026-11"],
    [months("2026-10", "2026-11"), "--from 2026-10 --to 2026-11"],
  ])("期間を、取得のコマンドの引数にする: %o", (period, expected) => {
    expect(periodArguments(period)).toBe(expected);
  });
});

describe("resolveRange", () => {
  it("両端の月を含む時刻の範囲と、表示する期間にする", () => {
    const coverage = finishedMonths("2026-10", "2026-11");
    expect(resolveRange(months("2026-10", "2026-11"), coverage, command)).toEqual({
      range: { since: "2026-10-01T00:00:00Z", until: "2026-12-01T00:00:00Z" },
      label: "2026-10〜2026-11",
    });
    expect(resolveRange(months("2026-11"), coverage, command).label).toBe("2026-11");
  });

  it("年をまたぐ期間を、時刻の範囲にする", () => {
    const coverage = finishedMonths("2026-12", "2027-01");
    expect(resolveRange(months("2026-12", "2027-01"), coverage, command).range).toEqual({
      since: "2026-12-01T00:00:00Z",
      until: "2027-02-01T00:00:00Z",
    });
  });

  it("全期間は、取得が終わった最後の月までにする", () => {
    expect(resolveRange({ all: true }, finishedMonths("2026-10", "2026-11"), command)).toEqual({
      range: { since: "2026-10-01T00:00:00Z", until: "2026-12-01T00:00:00Z" },
      label: "全期間（〜2026-11）",
    });
  });

  it("全期間の始まりが空なら、最初から読む", () => {
    const coverage: Coverage = { all: { from: "", to: "2026-11" }, missing: () => [] };
    expect(resolveRange({ all: true }, coverage, command).range.since).toBe("");
  });

  it("途中の月だけが足りないときも、その月と取得のコマンドを表示する", () => {
    const coverage = finishedMonths("2026-09", "2026-11");
    const expected = `データが足りない月があります: 2026-10\n先に取得してください: ${command}`;
    expect(() => resolveRange(months("2026-09", "2026-11"), coverage, command)).toThrow(expected);
    expect(() => resolveRange({ all: true }, coverage, command)).toThrow(expected);
  });

  it("終わった月が1つもなければ、全期間の取得を案内する", () => {
    expect(() => resolveRange({ all: true }, finishedMonths(), command)).toThrow(/fetch\.ts/);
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

describe("parseRefresh", () => {
  it("日付は手元の時刻の0時とみなし、時刻も受け付ける", () => {
    expect(parseRefresh("2026-12-01", now)).toBe(new Date("2026-12-01T00:00").toISOString());
    expect(parseRefresh("2026-12-01T15:30", now)).toBe(new Date("2026-12-01T15:30").toISOString());
  });

  it("省くと、空の文字列にする", () => {
    expect(parseRefresh(undefined, now)).toBe("");
  });

  it.each(["", "2026-12", "2026-13-01", "昨日", "2099-01-01"])("%sは、エラーにする", (value) => {
    expect(() => parseRefresh(value, now)).toThrow(CommandError);
  });
});
