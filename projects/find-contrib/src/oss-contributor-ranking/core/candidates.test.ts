import { describe, expect, it } from "vite-plus/test";

import { selectCandidates } from "./candidates.ts";
import { formula, noOverrides, pkg } from "./testing.ts";

describe("selectCandidates", () => {
  it.each([
    ["利用99・スター9は除外", { dependentRepositories: 99, stars: 9 }, "low-usage"],
    ["利用100・スター9は残す", { dependentRepositories: 100, stars: 9 }, null],
    [
      "利用1・スター999・直接1001は除外",
      { dependentRepositories: 1, stars: 999, directDependents: 1001 },
      "implausible-usage",
    ],
    ["利用0はデータなしとして残す", { dependentRepositories: 0, stars: 999, directDependents: 5000 }, null],
    ["ちょうど1000倍は残す", { dependentRepositories: 50, stars: 999, directDependents: 50_000 }, null],
    ["GitHubにないものは除外", { stars: null }, "missing-repository"],
  ])("%s", (_, values, reason) => {
    const { excluded } = selectCandidates([pkg(values)], {}, formula, noOverrides);

    expect(excluded[0]?.reason ?? null).toBe(reason);
  });

  it("同じリポジトリは、残ったパッケージの最大値で1つにまとめる", () => {
    const { candidates } = selectCandidates(
      [
        pkg({ name: "spam", repository: "a/b", directDependents: 9000, dependentRepositories: 1, stars: 5 }),
        pkg({ name: "big", repository: "a/b", directDependents: 700, dependentRepositories: 300 }),
        pkg({ name: "small", repository: "a/b", directDependents: 20, dependentRepositories: 900 }),
      ],
      {},
      formula,
      noOverrides,
    );

    expect(candidates).toEqual([
      expect.objectContaining({ topPackage: "big", directDependents: 700, dependentRepositories: 300 }),
    ]);
  });

  it("まとめる前に水増しパッケージを除外し、正規のパッケージを残す", () => {
    const { candidates, excluded } = selectCandidates(
      [
        pkg({ name: "spam", repository: "a/b", directDependents: 5000, dependentRepositories: 1 }),
        pkg({ name: "real", repository: "a/b", directDependents: 300, dependentRepositories: 800 }),
      ],
      {},
      formula,
      noOverrides,
    );

    expect(candidates).toEqual([expect.objectContaining({ topPackage: "real", directDependents: 300 })]);
    expect(excluded).toEqual([
      { language: "rust", repository: "a/b", package: "spam", directDependents: 5000, reason: "implausible-usage" },
    ]);
  });

  it("Goだけ直接利用数を補正する", () => {
    const usage = { "github.com/a/one": { direct: 1, indirect: 1 } };
    const { candidates } = selectCandidates(
      [pkg({ language: "go", name: "github.com/a/one", repository: "a/one", directDependents: 1000 }), pkg()],
      usage,
      formula,
      noOverrides,
    );

    expect(candidates.map(({ language, directDependents }) => [language, directDependents])).toEqual([
      ["go", 500],
      ["rust", 500],
    ]);
  });

  it("言語ごとに直接利用数の多い順、同数はリポジトリ名の順に並べる", () => {
    const { candidates } = selectCandidates(
      [
        pkg({ repository: "b/b", directDependents: 10 }),
        pkg({ language: "python", repository: "p/p", directDependents: 1 }),
        pkg({ repository: "c/c", directDependents: 20 }),
        pkg({ repository: "a/a", directDependents: 10 }),
      ],
      {},
      formula,
      noOverrides,
    );

    expect(candidates.map(({ repository }) => repository)).toEqual(["p/p", "c/c", "a/a", "b/b"]);
  });

  it("GitHubに対応付けられないパッケージはunmappedに入れる", () => {
    const unmappedPackage = pkg({ repository: null });
    const result = selectCandidates([unmappedPackage], {}, formula, noOverrides);

    expect(result).toEqual({ candidates: [], excluded: [], unmapped: [unmappedPackage] });
  });

  it("includeRepositoriesは除外条件より優先し、GitHubにないスター数は0とする", () => {
    const overrides = {
      ...noOverrides,
      includeRepositories: [
        { language: "rust" as const, repository: "a/low", reason: "確認済み" },
        { language: "rust" as const, repository: "a/implausible", reason: "確認済み" },
        { language: "rust" as const, repository: "a/missing", reason: "確認済み" },
      ],
    };
    const { candidates, excluded } = selectCandidates(
      [
        pkg({ repository: "a/low", dependentRepositories: 1, stars: 1 }),
        pkg({ repository: "a/implausible", directDependents: 5000, dependentRepositories: 1, stars: 100 }),
        pkg({ repository: "a/missing", directDependents: 10, stars: null }),
      ],
      {},
      formula,
      overrides,
    );

    expect(excluded).toEqual([]);
    expect(candidates.map(({ repository, stars }) => [repository, stars])).toEqual([
      ["a/implausible", 100],
      ["a/low", 1],
      ["a/missing", 0],
    ]);
  });

  it("excludeRepositoriesは同じ言語のリポジトリを理由overrideで除外する", () => {
    const overrides = {
      ...noOverrides,
      excludeRepositories: [{ language: "rust" as const, repository: "owner/pkg", reason: "水増し" }],
    };
    const { candidates, excluded } = selectCandidates([pkg(), pkg({ language: "python" })], {}, formula, overrides);

    expect(candidates.map(({ language }) => language)).toEqual(["python"]);
    expect(excluded).toEqual([
      { language: "rust", repository: "owner/pkg", package: null, directDependents: 500, reason: "override" },
    ]);
  });
});
