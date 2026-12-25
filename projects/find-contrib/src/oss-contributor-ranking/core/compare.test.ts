import { describe, expect, it } from "vite-plus/test";

import type { RankingResult } from "../commands/calculate.ts";
import { compareResults } from "./compare.ts";
import { assignRanks, type PersonScore } from "./score.ts";
import { formula } from "./testing.ts";
import type { Language } from "./types.ts";

type Points = Partial<Record<Language, number>>;
type Entry = [login: string, points: Points];

/** 並び順どおりに、全体と言語別の順位を付けた結果を作る。 */
function result(id: string, entries: Entry[]): RankingResult {
  const people = assignRanks(
    entries.map(([login, points]) => ({
      login,
      points: Object.values(points).reduce((sum, value) => sum + value, 0),
      byLanguage: Object.fromEntries(
        Object.entries(points).map(([language, value]) => [language, { points: value, rank: 0 }]),
      ) as PersonScore["byLanguage"],
      contributions: [],
    })),
  );
  for (const { id: language } of formula.languages) {
    const ranked = people
      .flatMap(({ byLanguage }) => (byLanguage[language] ? [byLanguage[language]] : []))
      .sort((a, b) => b.points - a.points);
    for (const [index, { rank }] of assignRanks(ranked).entries()) ranked[index]!.rank = rank;
  }

  return { id, formula, people } as unknown as RankingResult;
}

/** 名前の順に点が下がる、PHPだけの人の一覧を作る。 */
function phpPeople(logins: string[]): Entry[] {
  return logins.map((login, index) => [login, { php: 10_000 - index }]);
}

/** p0001から始まる、連番の名前を作る。 */
const numbered = (count: number) =>
  Array.from({ length: count }, (_, index) => `p${String(index + 1).padStart(4, "0")}`);

/** 見出しで指定した節の、表の中身の行を取り出す。 */
function rows(markdown: string, heading: string): string[] {
  const section = markdown.split(/^## /m).find((text) => text.startsWith(heading))!;
  return section
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .slice(2);
}

/** 表の1列目の値を取り出す。 */
const firstColumn = (lines: string[]) => lines.map((line) => line.split("|")[1]!.trim());

describe("compareResults", () => {
  const before = result("2027-01-15-f1", phpPeople(["a", "b"]));
  const after = result("2027-01-15-f2", phpPeople(["b", "a", "c"]));

  it("一致数、動いた人、言語の割合を示す", () => {
    const markdown = compareResults(before, after);
    expect(markdown).toContain("| 全体 | 2 / 3 |");
    expect(markdown).toContain("| a | 1 | 2 |");
    expect(markdown).toContain("| c | なし | 3 |");
    expect(markdown).toContain("## 言語ごとの点の割合");
  });

  it("見出しに、比べた2つの識別子を入れる", () => {
    expect(compareResults(before, after).split("\n")[0]).toBe("# 版の比較：2027-01-15-f1 → 2027-01-15-f2");
  });

  it("一致数は全体と、人がいる言語を表示名で出す", () => {
    const markdown = compareResults(
      result("x", [["a", { javascript: 10, php: 5 }]]),
      result("y", [
        ["a", { php: 10 }],
        ["b", { php: 5 }],
      ]),
    );
    expect(rows(markdown, "上位100人の一致数")).toEqual([
      "| 全体 | 1 / 2 |",
      "| JavaScript | 0 / 1 |",
      "| PHP | 1 / 2 |",
    ]);
  });

  it("上位は並び順の先頭100人とする", () => {
    const names = numbered(101);
    const swapped = [...names.slice(0, 99), names[100]!, names[99]!];
    const markdown = compareResults(result("x", phpPeople(names)), result("y", phpPeople(swapped)));
    expect(rows(markdown, "上位100人の一致数")).toEqual(["| 全体 | 99 / 100 |", "| PHP | 99 / 100 |"]);
  });

  it("小文字のGitHub名で照合し、後の表記を優先し、いない側は「なし」にする", () => {
    const markdown = compareResults(
      result("x", phpPeople(["Alice", "Gone", "Carol"])),
      result("y", phpPeople(["carol", "ALICE"])),
    );
    expect(rows(markdown, "順位が大きく動いた人")).toEqual([
      "| carol | 3 | 1 | 9998.00 | 10000.00 |",
      "| ALICE | 1 | 2 | 10000.00 | 9999.00 |",
      "| Gone | 2 | なし | 9999.00 | なし |",
    ]);
  });

  it("差の大きい順、よい方の順位、名前の順に並べ、順位が同じ人は出さない", () => {
    const markdown = compareResults(
      result("x", phpPeople(["a", "y", "c", "m", "e", "f"])),
      result("y", phpPeople(["a", "c", "y", "f", "e", "m"])),
    );
    expect(firstColumn(rows(markdown, "順位が大きく動いた人"))).toEqual(["f", "m", "c", "y"]);
  });

  it("どちらでも1,000位より下の人は出さない", () => {
    const names = numbered(1003);
    const moved = [names[1000]!, ...names.slice(0, 1000), names[1002]!, names[1001]!];
    const movers = firstColumn(
      rows(compareResults(result("x", phpPeople(names)), result("y", phpPeople(moved))), "順位が大きく動いた人"),
    );
    expect(movers[0]).toBe("p1001");
    expect(movers).not.toContain("p1002");
    expect(movers).not.toContain("p1003");
  });

  it("動いた人は50人まで出す", () => {
    const names = numbered(60);
    const markdown = compareResults(result("x", phpPeople(names)), result("y", phpPeople(names.toReversed())));
    expect(rows(markdown, "順位が大きく動いた人")).toHaveLength(50);
  });

  it("全体の上位100人の点に占める、言語ごとの割合と変化を出す", () => {
    const others: Entry[] = numbered(98).map((login) => [login, { php: 0 }]);
    const markdown = compareResults(
      result("x", [["a", { php: 60 }], ["b", { javascript: 30, php: 10 }], ...others, ["low", { php: 0 }]]),
      result("y", [["a", { javascript: 50 }], ["b", { php: 50 }], ...others, ["low", { ruby: 0 }]]),
    );
    expect(rows(markdown, "言語ごとの点の割合")).toEqual([
      "| JavaScript | 30.0 | 50.0 | 20.0 |",
      "| PHP | 70.0 | 50.0 | -20.0 |",
      "| Ruby | 0.0 | 0.0 | 0.0 |",
    ]);
  });
});
