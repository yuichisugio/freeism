/** @see ./distribute.ts */
import { describe, expect, it } from "vite-plus/test";

import type { Dependency } from "../../infra/github-dependencies/source.ts";
import { DEFAULT_WEIGHTS, distribute, readWeights, type Weights } from "./distribute.ts";

const library = { name: "hono", points: 100, repositories: ["honojs/hono"] };

/** 依存を1件作る。 */
const dependency = (repository: string | null, changes: Partial<Dependency> = {}): Dependency => ({
  source: "honojs/hono",
  path: "package.json",
  manager: "npm",
  package: repository?.split("/")[1] ?? "private-tool",
  repository,
  ...changes,
});

const run = (dependencies: Dependency[], weights: Partial<Weights> = {}, points = 100) =>
  distribute({ ...library, points }, dependencies, { ...DEFAULT_WEIGHTS, ...weights });

/** 名前と点の組にする。 */
const pointsByName = (dependencies: Dependency[], weights: Partial<Weights> = {}) =>
  Object.fromEntries(run(dependencies, weights).rows.map((row) => [row.name, row.points]));

describe("distribute", () => {
  it("本体に割合を残し、残りを重みで分けて、点の高い順に並べる", () => {
    const { rows } = run([dependency("evanw/esbuild"), dependency("colinhacks/zod")], {
      weights: { "evanw/esbuild": 3 },
    });

    expect(rows).toEqual([
      {
        rank: 1,
        name: "hono",
        points: 50,
        weight: null,
        manifests: null,
        url: "https://github.com/honojs/hono",
      },
      {
        rank: 2,
        name: "evanw/esbuild",
        points: 37.5,
        weight: 3,
        manifests: 1,
        url: "https://github.com/evanw/esbuild",
      },
      {
        rank: 3,
        name: "colinhacks/zod",
        points: 12.5,
        weight: 1,
        manifests: 1,
        url: "https://github.com/colinhacks/zod",
      },
    ]);
  });

  it("同じ点は、同じ順位にする", () => {
    const { rows } = run([dependency("a/a"), dependency("b/b")]);

    expect(rows.map((row) => row.rank)).toEqual([1, 2, 2]);
  });

  it("リポジトリごとに1つにまとめ、書かれたファイルを数える", () => {
    const types = "DefinitelyTyped/DefinitelyTyped";
    const { rows } = run([
      dependency(types, { package: "@types/node" }),
      dependency(types, { package: "@types/ws" }),
      dependency(types.toLowerCase(), { path: "docs/package.json" }),
    ]);

    expect(rows[0]).toMatchObject({ name: "hono" });
    expect(rows.slice(1)).toMatchObject([{ name: types, manifests: 2, points: 50 }]);
  });

  it("リポジトリが分からないものは、管理ツールと名前ごとに1つにする", () => {
    const { rows } = run([
      dependency(null),
      dependency(null, { manager: "crates" }),
      dependency(null, { path: "docs/package.json" }),
    ]);

    expect(rows.slice(1).map(({ name, url, manifests }) => [name, url, manifests])).toEqual([
      ["crates:private-tool", "", 1],
      ["npm:private-tool", "", 2],
    ]);
  });

  it("対象のOSS自身を除く", () => {
    const { rows } = run([dependency("HonoJS/Hono"), dependency("a/a")]);

    expect(rows.map((row) => row.name)).toEqual(["hono", "a/a"]);
  });

  it("excludeで始まるパスのファイルは読まない", () => {
    const dependencies = [
      dependency("a/a"),
      dependency("b/b", { path: "benchmarks/jsx/package.json" }),
    ];

    expect(pointsByName(dependencies, { exclude: ["benchmarks/"] })).toEqual({
      hono: 50,
      "a/a": 50,
    });
  });

  it("重みの名前は、大文字と小文字を区別しない", () => {
    const dependencies = [dependency("Microsoft/TypeScript"), dependency(null)];
    const weights = { "microsoft/typescript": 0, "NPM:Private-Tool": 4 };

    expect(pointsByName(dependencies, { weights })).toEqual({
      hono: 50,
      "npm:private-tool": 50,
      "Microsoft/TypeScript": 0,
    });
    expect(run(dependencies, { weights }).unmatched).toEqual([]);
  });

  it("依存先にない重みの名前を返す", () => {
    expect(run([dependency("a/a")], { weights: { "no/such": 2 } }).unmatched).toEqual(["no/such"]);
  });

  it("依存先がないか、重みの合計が0なら、すべてを本体の点にする", () => {
    expect(pointsByName([])).toEqual({ hono: 100 });
    expect(pointsByName([dependency("a/a")], { weights: { "a/a": 0 } })).toEqual({
      hono: 100,
      "a/a": 0,
    });
  });

  it("分けた点の合計が、どの順に足しても、元の点と同じになる", () => {
    for (const points of [0, 0.1, 99.99999999999999, 122.9, 128]) {
      for (const own of [0, 0.1, 1 / 3, 0.5, 1]) {
        for (const count of [1, 3, 7, 49, 300]) {
          const dependencies = Array.from({ length: count }, (_, i) => dependency(`a/${i}`));
          const weights = Object.fromEntries(dependencies.map((_, i) => [`a/${i}`, (i % 7) + 0.1]));
          const shares = run(dependencies, { own, weights }, points).rows.map((row) => row.points);
          const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

          expect(sum(shares)).toBe(points);
          expect(sum(shares.toReversed())).toBe(points);
          expect(Math.min(...shares)).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });
});

describe("readWeights", () => {
  it("省いた項目は、既定の値にする", () => {
    expect(readWeights({ weights: { "a/a": 2 } })).toEqual({
      own: 0.5,
      exclude: [],
      weights: { "a/a": 2 },
    });
  });

  it.each([
    [[], /オブジェクト/],
    [{ owm: 0.5 }, /知らない項目.*owm/],
    [{ own: 1.5 }, /own.*1\.5/],
    [{ own: "0.5" }, /own/],
    [{ exclude: "benchmarks/" }, /exclude/],
    [{ exclude: [""] }, /exclude/],
    [{ weights: [1] }, /weights/],
    [{ weights: { "a/a": -1 } }, /a\/a.*-1/],
    [{ weights: { "a/a": "3" } }, /a\/a/],
  ])("%jは、何が違うかを示すエラーにする", (written, message) => {
    expect(() => readWeights(written)).toThrow(message);
  });
});
