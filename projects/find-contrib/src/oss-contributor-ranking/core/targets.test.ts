import { describe, expect, it } from "vite-plus/test";

import type { Candidate } from "./candidates.ts";
import { candidatesToFetch, MissingActivityError, selectTargets } from "./targets.ts";
import { activity, candidate, formula, noOverrides } from "./testing.ts";
import type { Overrides, RepositoryActivity } from "./types.ts";

/** 貢献者データをリポジトリ名で引けるようにして、対象を確定する。 */
function run(
  candidates: Candidate[],
  activities: RepositoryActivity[],
  overrides: Partial<Overrides> = {},
  failedRepositories: string[] = [],
  usedFormula = formula,
) {
  return selectTargets(
    candidates,
    new Map(activities.map((data) => [data.repository, data])),
    usedFormula,
    { ...noOverrides, ...overrides },
    new Set(failedRepositories),
  );
}

/** prefix0からの連番の作者が、同じ件数ずつコミットしたことにする。 */
const authors = (length: number, commits: number, prefix = "u") =>
  Object.fromEntries(Array.from({ length }, (_, i) => [`${prefix}${i}`, commits]));

const eight = (commits: number) => authors(8, commits);

/** 本体と部品の2件を、直接利用数100と900で用意する。 */
const wholeAndPart = [candidate("a/whole", 100), candidate("a/part", 900)];

/** 結果に含まれるリポジトリ名を取り出す。 */
const names = (candidates: Candidate[]) => candidates.map(({ repository }) => repository);

describe("candidatesToFetch", () => {
  it("言語ごとに直接利用10以上の上位と、alwaysCandidatesを返す", () => {
    const small = { ...formula, selection: { ...formula.selection, maxPerLanguage: 2 } };
    const result = candidatesToFetch(
      [
        candidate("a/nine", 9),
        candidate("a/third", 30),
        candidate("a/first", 50),
        candidate("a/second", 40),
        candidate("laravel/framework", 1),
        { ...candidate("a/go", 10), language: "go" },
      ],
      small,
    );

    // 上限2件の1.3倍は、切り捨てて2件になる。
    expect(names(result)).toEqual(["a/first", "a/second", "laravel/framework", "a/go"]);
  });
});

describe("selectTargets", () => {
  it("作者とコミットの95%以上が含まれる部品を本体へまとめ、利用数は最大値にする", () => {
    const result = run(wholeAndPart, [
      activity("a/whole", { ...eight(100), extra: 50 }),
      activity("a/part", eight(10)),
    ]);

    expect(result.merged).toEqual([{ language: "php", repository: "a/part", into: "a/whole", containment: 1 }]);
    expect(result.targets).toEqual([expect.objectContaining({ repository: "a/whole", directDependents: 900 })]);
  });

  it.each([
    ["作者が7人の部品", authors(7, 10), authors(8, 100)],
    ["[bot]を数えて8人になる部品", { ...authors(7, 10), "x[bot]": 10 }, { ...authors(7, 100), "x[bot]": 100 }],
    ["コミット0件の人を数えて8人になる部品", { ...authors(7, 10), u7: 0 }, authors(8, 100)],
    ["コミットの合計が本体より少なくない部品", eight(10), eight(10)],
    ["作者の95%未満しか本体にいない部品", { ...authors(18, 100), u18: 1, u19: 1 }, authors(18, 200)],
    ["コミットの95%未満しか本体に含まれない部品", eight(100), { ...authors(8, 94), extra: 1000 }],
  ])("%sはまとめない", (_, part, whole) => {
    const result = run(wholeAndPart, [activity("a/whole", whole), activity("a/part", part)]);

    expect(result.merged).toEqual([]);
  });

  it("作者は小文字で照合し、表記違いは合算する", () => {
    const result = run(wholeAndPart, [
      activity("a/whole", { ...authors(8, 20, "U"), extra: 1 }),
      activity("a/part", { ...eight(10), U0: 10 }),
    ]);

    expect(result.merged).toEqual([expect.objectContaining({ repository: "a/part", containment: 1 })]);
  });

  it("条件を満たす本体が複数あれば、含まれる割合が最も高いものを選ぶ", () => {
    const result = run(
      [candidate("a/part", 30), candidate("a/near", 20), candidate("a/full", 10)],
      [
        activity("a/part", authors(20, 10)),
        // 本体の2件どうしがまとまらないように、それぞれに別の作者を加える。
        activity("a/near", { ...authors(19, 100), ...authors(10, 100, "v") }),
        activity("a/full", { ...authors(20, 100), ...authors(10, 100, "w") }),
      ],
    );

    expect(result.merged).toEqual([expect.objectContaining({ repository: "a/part", into: "a/full" })]);
  });

  it("AがBに、BがCにまとまるときは、AもCへまとめる", () => {
    const shared = authors(19, 100);
    const others = authors(21, 100, "v");
    const result = run(
      [candidate("a/a", 900), candidate("a/b", 50), candidate("a/c", 20)],
      [
        activity("a/a", authors(20, 10)),
        activity("a/b", { ...shared, u0: 10, u1: 10, ...others }),
        activity("a/c", { ...authors(19, 200), u0: 0, u1: 0, ...authors(21, 200, "v") }),
      ],
    );

    expect(result.merged.map(({ repository, into }) => [repository, into])).toEqual([
      ["a/a", "a/c"],
      ["a/b", "a/c"],
    ]);
    expect(result.targets).toEqual([expect.objectContaining({ repository: "a/c", directDependents: 900 })]);
  });

  it("別の言語の候補へはまとめない", () => {
    const result = run(
      [candidate("a/part", 100), { ...candidate("a/whole", 100), language: "go" }],
      [activity("a/whole", eight(100)), activity("a/part", eight(10))],
    );

    expect(result.merged).toEqual([]);
  });

  it("separateで指定したものはまとめない", () => {
    const result = run(wholeAndPart, [activity("a/whole", eight(100)), activity("a/part", eight(10))], {
      separate: [{ language: "php", repository: "a/part", reason: "別のOSS" }],
    });

    expect(result.merged).toEqual([]);
    expect(names(result.targets)).toEqual(["a/part", "a/whole"]);
  });

  it("mergeで指定したものは、条件に関係なくまとめる", () => {
    const result = run(wholeAndPart, [activity("a/whole", { x: 1 }), activity("a/part", { y: 100 })], {
      merge: [{ language: "php", repository: "a/part", into: "a/whole", reason: "引っ越し" }],
    });

    expect(result.merged).toEqual([{ language: "php", repository: "a/part", into: "a/whole", containment: null }]);
    expect(result.targets).toEqual([expect.objectContaining({ repository: "a/whole", directDependents: 900 })]);
  });

  it("自動の統合と逆向きのmergeを指定すると、指定した向きにまとめる", () => {
    // 自動の判定では、a/newがa/oldにまとまる。
    const result = run(
      [candidate("a/old", 100), candidate("a/new", 900)],
      [activity("a/old", eight(100)), activity("a/new", eight(10))],
      { merge: [{ language: "php", repository: "a/old", into: "a/new", reason: "引っ越し" }] },
    );

    expect(result.merged).toEqual([{ language: "php", repository: "a/old", into: "a/new", containment: null }]);
    expect(names(result.targets)).toEqual(["a/new"]);
  });

  it("上限までの候補に貢献者データがなければ、一覧を付けて止める", () => {
    const execute = () => run([candidate("a/none", 50), candidate("a/failed", 40)], [], {}, ["a/failed"]);

    expect(execute).toThrow(MissingActivityError);
    expect(execute).toThrow(expect.objectContaining({ missing: [candidate("a/none", 50)] }));
  });

  it("通信の失敗で取得できなかったOSSは、unavailableに入れて続ける", () => {
    const result = run([candidate("a/failed", 50), candidate("a/ok", 40)], [activity("a/ok", {})], {}, [
      "a/failed",
    ]);

    expect(names(result.unavailable)).toEqual(["a/failed"]);
    expect(names(result.targets)).toEqual(["a/ok"]);
  });

  it("両方が404のOSSは対象から外し、片方だけなら対象に残す", () => {
    const result = run(
      [candidate("a/both", 50), candidate("a/one", 40)],
      [
        { ...activity("a/both", {}), commitStatus: 404, issueStatus: 404 },
        { ...activity("a/one", { x: 1 }), issueStatus: 404 },
      ],
    );

    expect(names(result.unavailable)).toEqual(["a/both"]);
    expect(names(result.partial)).toEqual(["a/one"]);
    expect(names(result.targets)).toEqual(["a/one"]);
  });

  it("直接利用9は対象にせず、10は対象にする", () => {
    const result = run(
      [candidate("symfony/symfony", 9), candidate("a/ten", 10)],
      [activity("symfony/symfony", {}), activity("a/ten", {})],
    );

    expect(names(result.targets)).toEqual(["a/ten"]);
  });

  it("下限と上限は、統合で最大値にした後の利用数に適用する", () => {
    const one = { ...formula, selection: { ...formula.selection, maxPerLanguage: 1, candidateRatio: 3 } };
    const result = run(
      [candidate("a/other", 100), candidate("a/part", 900), candidate("symfony/symfony", 5)],
      [activity("a/other", {}), activity("a/part", eight(10)), activity("symfony/symfony", eight(100))],
      {},
      [],
      one,
    );

    expect(result.targets).toEqual([
      expect.objectContaining({ repository: "symfony/symfony", directDependents: 900 }),
    ]);
  });

  it("対象は、言語の順、直接利用数の多い順、リポジトリ名の順に並べる", () => {
    const result = run(
      [
        candidate("a/b", 20),
        candidate("a/a", 20),
        candidate("a/top", 30),
        { ...candidate("a/js", 10), language: "javascript" },
      ],
      ["a/b", "a/a", "a/top", "a/js"].map((repository) => activity(repository, {})),
    );

    expect(names(result.targets)).toEqual(["a/js", "a/top", "a/a", "a/b"]);
  });
});
