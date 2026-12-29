import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vite-plus/test";

import { languageBudgets } from "../core/formula.ts";
import { activity, formula, noOverrides, pkg } from "../core/testing.ts";
import type { Lists, OssEntry, Summary, TopEntry, UserResult } from "../../../site/src/lib/data.ts";
import { findUser, shardOf } from "../../../site/src/lib/user-shard.ts";
import { sampleSnapshot } from "../snapshot/sample.ts";
import { writeSnapshot, type Snapshot } from "../snapshot/snapshot.ts";
import { calculate, writeResult } from "./calculate.ts";
import { exportSite, exportSiteCommand } from "./export-site.ts";

const x = sampleSnapshot.activities.get("o/x")!;
const y = sampleSnapshot.activities.get("o/y")!;

// 1回の書き出しで4,096個のファイルを作るので、混んでいる環境では既定の5秒を超える。
vi.setConfig({ testTimeout: 30_000 });

/** 未割当、非表示、片方だけの取得、オブジェクトが初めから持つ名前を含む入力。 */
const snapshot: Snapshot = {
  ...sampleSnapshot,
  packages: [
    ...sampleSnapshot.packages,
    pkg({ language: "php", name: "unmapped", repository: null }),
    pkg({ language: "rust", name: "o/z", repository: "o/z", stars: 7 }),
  ],
  activities: new Map([
    ["o/x", x],
    ["o/y", y],
    [
      "o/z",
      {
        ...activity("o/z", { constructor: 1 }),
        issueStatus: 404,
        anonymousCommits: 1,
        hidden: { commits: 2, pullRequests: 0, issues: 0 },
      },
    ],
  ]),
};

const result = calculate(snapshot, formula, noOverrides);
const budgets = languageBudgets(formula);
const round = (points: number) => Math.round(points * 1e6) / 1e6;

// 計算例の重みは、Xが200、Yが150。
const pointsX = (budgets.get("php")! * 200) / 350;
const pointsY = (budgets.get("php")! * 150) / 350;
const pointsZ = budgets.get("rust")!;

let root: string;
let directory: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "export-site-"));
  directory = join(root, "data");
  await exportSite(result, directory, true);
});
afterAll(async () => {
  await rm(root, { recursive: true });
});

/** 書き出したJSONを読む。 */
async function read<T>(path: string, base = directory): Promise<T> {
  return JSON.parse(await readFile(join(base, path), "utf8")) as T;
}

/** 検索と同じように、1つのファイルだけから本人の結果を引く。 */
async function search(login: string, base = directory): Promise<UserResult | null> {
  return findUser(await read(`users/${await shardOf(login)}.json`, base), login);
}

describe("exportSite", () => {
  it("4,096個のファイルに分け、本人の内訳を1つのファイルだけで表示できる", async () => {
    const files = await readdir(join(directory, "users"));
    expect(files).toHaveLength(4096);
    expect(files.toSorted()[0]).toBe("000.json");
    expect(files.toSorted().at(-1)).toBe("fff.json");

    const pointsA = (pointsX * 10) / 16;
    expect(await search("a")).toEqual({
      login: "A",
      points: round(pointsA),
      rank: result.people.find(({ login }) => login === "A")!.rank,
      byLanguage: { php: { points: round(pointsA), rank: 2 } },
      contributions: [
        {
          language: "php",
          repository: "o/x",
          commits: 8,
          pullRequests: 1,
          issues: 2,
          points: round(pointsA),
          activity: 16,
          ossPoints: round(pointsX),
        },
      ],
    });
  });

  it("人がいない分割番号は空で、いない人は見つからない", async () => {
    expect(await read(`users/000.json`)).toEqual({});
    expect(await search("toString")).toBeNull();
    expect((await search("constructor"))!.login).toBe("constructor");
  });

  it("全体と言語別の人数とOSS数、未割当と非表示の割合を書く", async () => {
    const summary = await read<Summary>("summary.json");

    expect(summary.id).toBe("2027-01-15-f1");
    expect(summary.publishable).toBe(true);
    expect(summary.formula).toEqual(formula);
    expect(summary.peopleCount).toBe(3);
    expect(summary.ossCount).toBe(3);
    expect(summary.languages).toHaveLength(10);
    expect(summary.languages.find(({ id }) => id === "php")).toEqual({
      id: "php",
      label: "PHP",
      budget: round(budgets.get("php")!),
      ossCount: 2,
      peopleCount: 2,
    });
    const total = pointsX + pointsY + pointsZ;
    expect(summary.unassignedRatio).toBeCloseTo(pointsZ / 4 / total, 10);
    expect(summary.hiddenRatio).toBeCloseTo(pointsZ / 2 / total, 10);
  });

  it("全体と言語別の順位を書き、点のない言語は空にする", async () => {
    const all = await read<TopEntry[]>("top/all.json");
    expect(all).toEqual(
      result.people.map(({ rank, login, points, contributions }) => ({
        rank,
        login,
        points: round(points),
        repository: contributions[0]!.repository,
      })),
    );
    expect(await read("top/rust.json")).toEqual([
      { rank: 1, login: "constructor", points: round(pointsZ / 4), repository: "o/z" },
    ]);
    expect(await read("top/go.json")).toEqual([]);
    expect(await read("oss/go.json")).toEqual([]);
    expect(await readdir(join(directory, "top"))).toHaveLength(11);
    expect(await readdir(join(directory, "oss"))).toHaveLength(11);
  });

  it("言語別と全体のOSSを、点の多い順に書く", async () => {
    const [entryX, entryY, entryZ] = [
      { repository: "o/x", points: round(pointsX), directDependents: 10_000 },
      { repository: "o/y", points: round(pointsY), directDependents: 2_500 },
      { repository: "o/z", points: round(pointsZ), directDependents: 500 },
    ];
    expect(await read<OssEntry[]>("oss/php.json")).toEqual([entryX, entryY]);
    expect(await read<OssEntry[]>("oss/rust.json")).toEqual([entryZ]);
    expect(await read<OssEntry[]>("oss/all.json")).toEqual(
      [entryX, entryY, entryZ].toSorted((a, b) => b.points - a.points),
    );
  });

  it("除外、統合などの一覧を書く", async () => {
    const { excluded, merged, unmapped, unavailable, partial, automation } = result;

    expect(await read<Lists>("lists.json")).toEqual({
      excluded,
      merged,
      unmapped,
      unavailable,
      partial,
      automation,
    });
  });

  it("人とOSSは上位100件まで書き、件数は全部を数える", async () => {
    const numbers = Array.from({ length: 101 }, (_, index) => index);
    const logins = Object.fromEntries(numbers.map((index) => [`user${index}`, 1]));
    const many = {
      ...sampleSnapshot,
      packages: numbers.map((index) =>
        pkg({ language: "php", name: `o/p${index}`, repository: `o/p${index}`, directDependents: 1000 + index }),
      ),
      activities: new Map(numbers.map((index) => [`o/p${index}`, activity(`o/p${index}`, logins)])),
    };
    const target = join(root, "many");

    await exportSite(calculate(many, formula, noOverrides), target, true);

    for (const name of ["all", "php"]) {
      expect(await read(`top/${name}.json`, target)).toHaveLength(100);
      expect(await read(`oss/${name}.json`, target)).toHaveLength(100);
    }
    const summary = await read<Summary>("summary.json", target);
    expect([summary.ossCount, summary.peopleCount]).toEqual([101, 101]);
    expect(summary.languages.find(({ id }) => id === "php")!.ossCount).toBe(101);
  });

  it("前の書き出しのファイルを残さない", async () => {
    const target = join(root, "replaced");
    await exportSite(result, target, true);
    await writeFile(join(target, "old.json"), "{}");

    await exportSite({ ...result, people: [] }, target, true);

    expect(await readdir(target)).not.toContain("old.json");
    expect(await search("a", target)).toBeNull();
  });

  it("25MiBを超えるファイルがあれば、前の書き出しを残して失敗にする", async () => {
    const huge = { ...result, unmapped: [pkg({ name: "x".repeat(25 * 1024 * 1024), repository: null })] };

    await expect(exportSite(huge, directory, true)).rejects.toThrow("lists.json");

    expect((await read<Lists>("lists.json")).unmapped).toEqual(result.unmapped);
    expect(await readdir(root)).not.toContain("data.tmp");
  });
});

describe("exportSiteCommand", () => {
  /** 改訂番号の付いた結果を保存して、コマンドで書き出す。 */
  async function runCommand(name: string, input: Snapshot) {
    const results = join(root, name);
    const languages = formula.languages.filter(({ id }) => id === "php" || id === "rust");
    const revised = calculate(input, { ...formula, languages }, noOverrides, 2);
    await writeSnapshot(join(results, "snapshots", input.manifest.id), input);
    await writeResult(join(results, "rankings", revised.id), revised);
    const overridesPath = join(results, "overrides.json");
    await writeFile(overridesPath, JSON.stringify(noOverrides));
    const target = join(results, "data");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    await exportSiteCommand(revised.id, { resultsDirectory: results, overridesPath, directory: target });

    const errors = error.mock.calls.join("\n");
    log.mockRestore();
    error.mockRestore();
    return { target, errors, summary: await read<Summary>("summary.json", target) };
  }

  it("改訂番号の付いた結果を、元のスナップショットと合わせて書き出す", async () => {
    const { target, errors, summary } = await runCommand("passing", snapshot);

    expect(summary.id).toBe("2027-01-15-f1-r2");
    expect(summary.publishable).toBe(true);
    expect(errors).toBe("");
    expect((await search("a", target))!.contributions).toHaveLength(1);
  });

  it("公開前の確認に不合格でも書き出し、配信できないことを知らせる", async () => {
    const unapplied = { ...snapshot, manifest: { ...snapshot.manifest, hiddenListApplied: false } };

    const { target, errors, summary } = await runCommand("failing", unapplied);

    expect(summary.publishable).toBe(false);
    expect(errors).toContain("非表示の一覧を適用していない");
    expect(errors).toContain("このデータは配信できません");
    expect(await search("a", target)).not.toBeNull();
    expect(process.exitCode).toBeUndefined();
  });
});
