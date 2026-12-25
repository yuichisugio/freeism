import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { MissingActivityError } from "../core/targets.ts";
import { activity, formula, noOverrides, pkg } from "../core/testing.ts";
import { sampleSnapshot } from "../snapshot/sample.ts";
import type { Snapshot } from "../snapshot/snapshot.ts";
import { calculate, limitFormula, readOverrides, readResult, writeResult } from "./calculate.ts";

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "calculate-"));
});
afterEach(async () => {
  await rm(directory, { recursive: true });
});

/** 除外、統合、対応付けなし、取得の失敗、片方だけの取得を含む入力。 */
const listsSnapshot: Snapshot = {
  ...sampleSnapshot,
  manifest: { ...sampleSnapshot.manifest, failures: [{ repository: "o/failed", reason: "timeout" }] },
  packages: [
    ...sampleSnapshot.packages,
    pkg({ language: "php", name: "o/part", repository: "o/part", directDependents: 100 }),
    pkg({ language: "php", name: "o/failed", repository: "o/failed" }),
    pkg({ language: "php", name: "o/low", repository: "o/low", dependentRepositories: 1, stars: 1 }),
    pkg({ language: "php", name: "unmapped", repository: null }),
    pkg({ language: "rust", name: 'a,"b"', repository: "o/z" }),
  ],
  activities: new Map([
    ...sampleSnapshot.activities,
    ["o/part", activity("o/part", { A: 1 })],
    ["o/z", { ...activity("o/z", { b: 1, a: 1 }), issueStatus: 404 }],
  ]),
};

const overrides = {
  ...noOverrides,
  merge: [{ language: "php" as const, repository: "o/part", into: "o/x", reason: "部品" }],
};

/** gzipしたCSVを行に分ける。 */
async function readCsv(path: string): Promise<string[]> {
  return gunzipSync(await readFile(path))
    .toString()
    .split("\r\n");
}

describe("calculate", () => {
  it.each([
    [undefined, "2027-01-15-f1"],
    [2, "2027-01-15-f1-r2"],
  ])("改訂%sの識別子", (revision, id) => {
    expect(calculate(sampleSnapshot, formula, noOverrides, revision).id).toBe(id);
  });

  it("仕様の計算例と同じ割合で点を配り、自動化アカウントを除く", () => {
    const { people, automation } = calculate(sampleSnapshot, formula, noOverrides);

    expect(people.map((p) => p.login)).toEqual(["B", "A"]);
    expect(people[0]!.points / people[1]!.points).toBeCloseTo(642.857 / 357.143, 4);
    expect(automation).toEqual([{ login: "release-bot", activity: 3 }]);
  });

  it("除外、統合、対応付けなし、取得できなかったもの、片方だけのものを返す", () => {
    const result = calculate(listsSnapshot, formula, overrides);

    expect(result.excluded.map((e) => [e.repository, e.reason])).toEqual([["o/low", "low-usage"]]);
    expect(result.unmapped.map((p) => p.name)).toEqual(["unmapped"]);
    expect(result.merged.map((m) => [m.repository, m.into])).toEqual([["o/part", "o/x"]]);
    expect(result.unavailable.map((c) => c.repository)).toEqual(["o/failed"]);
    expect(result.partial.map((c) => c.repository)).toEqual(["o/z"]);
  });

  it("取得の失敗ではないのに貢献者データがなければ、計算を止める", () => {
    const snapshot = { ...sampleSnapshot, activities: new Map() };

    expect(() => calculate(snapshot, formula, noOverrides)).toThrow(MissingActivityError);
  });

  it("対象の数を制限した試し実行は、識別子を分ける", () => {
    const limited = limitFormula(formula, 1);
    const result = calculate(sampleSnapshot, limited, noOverrides, 2);

    expect(result.id).toBe("2027-01-15-f1-limit1-r2");
    expect(result.oss.map((o) => o.repository)).toEqual(["o/x"]);
  });
});

describe("readOverrides", () => {
  it("リポジトリ名を小文字にそろえる", async () => {
    const path = join(directory, "overrides.json");
    const entry = { language: "php", repository: "O/Part", reason: "理由" };
    await writeFile(
      path,
      JSON.stringify({
        automation: [{ login: "Bot-A", reason: "理由" }],
        human: [],
        repositories: [{ ...entry, package: "O/Part" }],
        excludeRepositories: [entry],
        includeRepositories: [entry],
        merge: [{ ...entry, into: "O/Whole" }],
        separate: [entry],
      }),
    );
    const lower = { ...entry, repository: "o/part" };

    expect(await readOverrides(path)).toEqual({
      automation: [{ login: "Bot-A", reason: "理由" }],
      human: [],
      repositories: [{ ...lower, package: "O/Part" }],
      excludeRepositories: [lower],
      includeRepositories: [lower],
      merge: [{ ...lower, into: "o/whole" }],
      separate: [lower],
    });
  });
});

describe("writeResult", () => {
  it("書いた結果を、同じ内容で読み戻す", async () => {
    const result = calculate(listsSnapshot, formula, overrides);
    const target = join(directory, result.id);

    await writeResult(target, result);

    expect(await readResult(target)).toEqual(result);
    expect((await readdir(target)).toSorted()).toEqual([
      "lists.json",
      "manifest.json",
      "oss.csv.gz",
      "ranking-all.csv.gz",
      "ranking-by-language.csv.gz",
      "result.jsonl.gz",
    ]);
    const json = async (name: string) => JSON.parse(await readFile(join(target, name), "utf8"));
    expect(await json("manifest.json")).toEqual({ id: result.id, formula, overrides });
    const { excluded, merged, unmapped, unavailable, partial, automation } = result;
    expect(await json("lists.json")).toEqual({
      excluded,
      merged,
      unmapped,
      unavailable,
      partial,
      automation,
    });
  });

  it("列名の行を持つCSVを、点は小数6桁で、引用して書く", async () => {
    const result = calculate(listsSnapshot, formula, overrides);
    const target = join(directory, result.id);

    await writeResult(target, result);

    const [b] = result.people;
    const all = await readCsv(join(target, "ranking-all.csv.gz"));
    expect(all.slice(0, 2)).toEqual(["rank,login,points", `1,${b!.login},${b!.points.toFixed(6)}`]);

    const byLanguage = await readCsv(join(target, "ranking-by-language.csv.gz"));
    expect(byLanguage[0]).toBe("language,rank,login,points");
    // 言語は計算式の順で、同じ順位はGitHub名の順になる。
    expect(byLanguage.slice(1, -1).map((row) => row.split(",").slice(0, 3).join(" "))).toEqual([
      "php 1 B",
      "php 2 A",
      "rust 1 A",
      "rust 1 B",
    ]);

    const oss = await readCsv(join(target, "oss.csv.gz"));
    expect(oss[0]).toBe(
      "language,repository,topPackage,directDependents,dependentRepositories,stars,activity,weight,points,unassigned,hidden",
    );
    const z = result.oss.find((o) => o.repository === "o/z")!;
    expect(oss).toContain(
      `rust,o/z,"a,""b""",500,500,500,2,${z.weight},${z.points.toFixed(6)},0.000000,0.000000`,
    );
  });

  it("同じ入力からは、同じバイト列のファイルを書く", async () => {
    const [first, second] = [join(directory, "first"), join(directory, "second")];

    await writeResult(first, calculate(listsSnapshot, formula, overrides));
    await writeResult(second, calculate(listsSnapshot, formula, overrides));

    for (const name of await readdir(first)) {
      expect(await readFile(join(second, name)), name).toEqual(await readFile(join(first, name)));
    }
  });

  it("すでにある結果を上書きしない", async () => {
    const result = calculate(sampleSnapshot, formula, noOverrides);
    const target = join(directory, result.id);
    await writeResult(target, result);

    await expect(writeResult(target, { ...result, people: [] })).rejects.toThrow("すでにあります");
    expect(await readResult(target)).toEqual(result);
    expect(await readdir(directory)).toEqual([result.id]);
  });
});
