import { describe, expect, it } from "vite-plus/test";

import type { Candidate } from "./candidates.ts";
import { languageBudgets, type Formula } from "./formula.ts";
import { assignRanks, scoreContributions } from "./score.ts";
import { activity, candidate, formula } from "./testing.ts";
import type { ContributorCount, RepositoryActivity } from "./types.ts";

/** 言語がPHPだけで、配分が1,000点になる計算式。 */
const phpOnly: Formula = {
  ...formula,
  totalPoints: 1000,
  languages: formula.languages.filter(({ id }) => id === "php"),
};

/** 貢献者データをリポジトリ名で引けるようにして、点を計算する。 */
function score(
  targets: Candidate[],
  activities: RepositoryActivity[],
  usedFormula = phpOnly,
  isAutomation: (login: string) => boolean = () => false,
) {
  return scoreContributions({
    targets,
    activities: new Map(activities.map((data) => [data.repository, data])),
    isAutomation,
    formula: usedFormula,
  });
}

/** 1人分の活動の件数を作る。 */
const count = (login: string, commits: number, pullRequests = 0, issues = 0): ContributorCount => ({
  login,
  commits,
  pullRequests,
  issues,
});

/** 件数を指定した貢献者データを作る。 */
const data = (
  repository: string,
  contributors: ContributorCount[],
  values: Partial<RepositoryActivity> = {},
): RepositoryActivity => ({ ...activity(repository, {}), contributors, ...values });

/** 仕様の計算例を計算する。 */
const scoreExample = () =>
  score(
    [candidate("o/x", 10_000), candidate("o/y", 2_500)],
    [data("o/x", [count("A", 8, 1, 2), count("B", 6)]), activity("o/y", { B: 81 })],
  );

describe("scoreContributions", () => {
  it("仕様の計算例と同じ点になる", () => {
    const { people, oss } = scoreExample();

    expect(oss.map((o) => [o.repository, o.weight])).toEqual([
      ["o/x", 200],
      ["o/y", 150],
    ]);
    expect(oss.map((o) => o.activity)).toEqual([16, 81]);
    expect(oss[0]!.points).toBeCloseTo(571.429, 3);
    const points = Object.fromEntries(people.map((p) => [p.login, p.points]));
    expect(points["B"]).toBeCloseTo(642.857, 3);
    expect(points["A"]).toBeCloseTo(357.143, 3);
    expect(people.map((p) => [p.login, p.rank])).toEqual([
      ["B", 1],
      ["A", 2],
    ]);
  });

  it("内訳は点の多い順に、件数と割合を持つ", () => {
    const b = scoreExample().people[0]!;

    expect(b.contributions.map((c) => [c.repository, c.commits, c.pullRequests, c.issues, c.share])).toEqual([
      ["o/y", 81, 0, 0, 1],
      ["o/x", 6, 0, 0, 0.375],
    ]);
    expect(b.byLanguage.php).toEqual({ points: b.points, rank: 1 });
  });

  it("表記の違うGitHub名を1人に合算し、全OSSで1つの表記にする", () => {
    const { people } = score(
      [candidate("o/x", 100), candidate("o/y", 100)],
      [data("o/x", [count("foo", 0, 0, 2), count("Foo", 3)]), activity("o/y", { FOO: 1 })],
    );

    expect(people.map((p) => p.login)).toEqual(["Foo"]);
    expect(people[0]!.contributions.map((c) => [c.repository, c.commits, c.issues, c.share])).toEqual([
      ["o/x", 3, 2, 1],
      ["o/y", 1, 0, 1],
    ]);
    expect(
      score([candidate("o/x", 100)], [data("o/x", [count("foo", 0, 0, 2), count("Foo", 3)])]).oss[0],
    ).toMatchObject({ activity: 4 });
  });

  it("未割当と非表示は総活動量に入り、自動化アカウントは入らない", () => {
    const { people, oss, unassigned, hidden, automation } = score(
      [candidate("o/x", 100)],
      [
        data("o/x", [count("A", 5), count("x[bot]", 90)], {
          anonymousCommits: 3,
          automatedCommits: 7,
          hidden: { commits: 2, pullRequests: 0, issues: 0 },
        }),
      ],
      phpOnly,
      (login) => login.endsWith("[bot]"),
    );

    expect(oss[0]!.activity).toBe(10);
    expect(people.map((p) => p.login)).toEqual(["A"]);
    expect(people[0]!.contributions[0]!.share).toBe(0.5);
    expect(unassigned).toBeCloseTo(300, 6);
    expect(hidden).toBeCloseTo(200, 6);
    expect(oss[0]).toMatchObject({ unassigned, hidden });
    expect(automation).toEqual([{ login: "x[bot]", activity: 90 }]);
  });

  it("未割当のアカウントは、大文字と小文字を区別せず、自動化の判定の前に分ける", () => {
    const { people, unassigned, automation } = score(
      [candidate("o/x", 100)],
      [activity("o/x", { A: 1, Ghost: 2, "invalid-email-address": 1 })],
      phpOnly,
      (login) => login !== "A",
    );

    expect(people.map((p) => p.login)).toEqual(["A"]);
    expect(unassigned).toBeCloseTo(750, 6);
    expect(automation).toEqual([]);
  });

  it("点の合計、未割当、非表示の和が、対象のある言語の配分と一致する", () => {
    const usedFormula = formula;
    const targets: Candidate[] = [
      candidate("o/x", 10_000),
      candidate("o/y", 30),
      { ...candidate("o/z", 77), language: "rust" },
    ];
    const { people, unassigned, hidden } = score(
      targets,
      [
        data("o/x", [count("a", 7, 2, 3), count("b", 11)], { anonymousCommits: 5 }),
        activity("o/y", { a: 3, c: 13, ghost: 1 }),
        data("o/z", [count("c", 1, 1, 1)], { hidden: { commits: 1, pullRequests: 1, issues: 1 } }),
      ],
      usedFormula,
    );
    const budgets = languageBudgets(usedFormula);
    const total = people.reduce((sum, p) => sum + p.points, unassigned + hidden);

    expect(total).toBeCloseTo(budgets.get("php")! + budgets.get("rust")!, 6);
  });

  it("同じリポジトリは言語ごとに別に計算し、自動化の活動は1回だけ数える", () => {
    const twoLanguages: Formula = {
      ...formula,
      languages: formula.languages.filter(({ id }) => id === "php" || id === "rust"),
    };
    const { oss, people, automation } = score(
      [{ ...candidate("o/x", 100), language: "rust" }, candidate("o/x", 100)],
      [activity("o/x", { A: 1, "x[bot]": 4 })],
      twoLanguages,
      (login) => login.endsWith("[bot]"),
    );

    expect(oss.map((o) => o.language)).toEqual(["php", "rust"]);
    expect(people[0]!.contributions.map((c) => c.language)).toEqual(
      oss.toSorted((a, b) => b.points - a.points).map((o) => o.language),
    );
    expect(people[0]!.byLanguage.php!.points + people[0]!.byLanguage.rust!.points).toBeCloseTo(
      people[0]!.points,
      6,
    );
    expect(automation).toEqual([{ login: "x[bot]", activity: 4 }]);
  });

  it("言語別の順位は、その言語の点だけで決める", () => {
    const twoLanguages: Formula = {
      ...formula,
      languages: formula.languages.filter(({ id }) => id === "php" || id === "rust"),
    };
    const { people } = score(
      [candidate("o/x", 100), { ...candidate("o/z", 100), language: "rust" }],
      [activity("o/x", { a: 3, b: 1 }), activity("o/z", { b: 1 })],
      twoLanguages,
    );

    expect(people.map((p) => [p.login, p.rank, p.byLanguage.php?.rank, p.byLanguage.rust?.rank])).toEqual([
      ["b", 1, 2, 1],
      ["a", 2, 1, undefined],
    ]);
  });

  it("同じ点の人は小文字のGitHub名の順に、同じ点の自動化も名前の順に並べる", () => {
    const { people, automation } = score(
      [candidate("o/x", 100)],
      [activity("o/x", { b: 1, C: 1, a: 1, "z-bot": 2, "Y-bot": 2, "x-bot": 1 })],
      phpOnly,
      (login) => login.endsWith("-bot"),
    );

    expect(people.map((p) => [p.login, p.rank])).toEqual([
      ["a", 1],
      ["b", 1],
      ["C", 1],
    ]);
    expect(automation.map((a) => a.login)).toEqual(["Y-bot", "z-bot", "x-bot"]);
  });

  it("活動のないOSSと貢献者には点を配らない", () => {
    const { people, oss, unassigned, hidden } = score([candidate("o/x", 100)], [activity("o/x", { a: 0 })]);

    expect(people).toEqual([]);
    expect(oss[0]).toMatchObject({ activity: 0, weight: 0, points: 0, unassigned: 0, hidden: 0 });
    expect([unassigned, hidden]).toEqual([0, 0]);
  });

  it("入力の順を変えても、同じ結果になる", () => {
    const targets = [candidate("o/x", 100), candidate("o/y", 100)];
    const activities = [
      data("o/x", [count("Foo", 3, 1), count("foo", 0, 0, 1), count("bar", 7), count("x[bot]", 2)]),
      data("o/y", [count("FOO", 2), count("Bar", 5), count("baz", 1, 0, 3)], { anonymousCommits: 1 }),
    ];
    const reversed = activities
      .toReversed()
      .map((repository) => ({ ...repository, contributors: repository.contributors.toReversed() }));
    const isAutomation = (login: string) => login.endsWith("[bot]");

    expect(score(targets.toReversed(), reversed, phpOnly, isAutomation)).toEqual(
      score(targets, activities, phpOnly, isAutomation),
    );
  });
});

describe("assignRanks", () => {
  it("同じ点は同じ順位にし、次の順位を飛ばす", () => {
    expect(assignRanks([{ points: 10 }, { points: 10 }, { points: 5 }]).map((x) => x.rank)).toEqual([
      1, 1, 3,
    ]);
  });

  it("小数6桁に丸めた点で、同点を判定する", () => {
    expect(
      assignRanks([{ points: 0.1 + 0.2 }, { points: 0.3 }, { points: 0.299998 }]).map((x) => x.rank),
    ).toEqual([1, 1, 3]);
  });
});
