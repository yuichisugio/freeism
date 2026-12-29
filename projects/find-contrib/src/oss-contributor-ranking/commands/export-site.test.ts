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

/** 最終更新日、未割当、非表示、片方だけの取得、オブジェクトが初めから持つ名前を含む入力。 */
const snapshot: Snapshot = {
  ...sampleSnapshot,
  packages: [
    ...sampleSnapshot.packages,
    pkg({ language: "php", name: "unmapped", repository: null }),
    pkg({ language: "rust", name: "o/z", repository: "o/z", stars: 7 }),
  ],
  activities: new Map([
    [
      "o/x",
      { ...x, commitsSyncedAt: "2026-12-20T00:00:00.000Z", issuesSyncedAt: "2026-11-10T00:00:00.000Z" },
    ],
    ["o/y", { ...y, commitsSyncedAt: "2026-12-21T00:00:00.000Z" }],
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
  await exportSite(result, snapshot.activities, directory, true);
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
          share: 10 / 16,
          points: round(pointsA),
          activity: 16,
          ossPoints: round(pointsX),
          syncedAt: "2026-11-10T00:00:00.000Z",
        },
      ],
    });
  });

  it("片方の最終更新日しかなければ、ある方を使う", async () => {
    const b = await search("b");

    expect(b!.contributions.map(({ repository, syncedAt }) => [repository, syncedAt])).toEqual([
      ["o/y", "2026-12-21T00:00:00.000Z"],
      ["o/x", "2026-11-10T00:00:00.000Z"],
    ]);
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
      result.people.map(({ rank, login, points }) => ({ rank, login, points: round(points) })),
    );
    expect(await read("top/rust.json")).toEqual([
      { rank: 1, login: "constructor", points: round(pointsZ / 4) },
    ]);
    expect(await read("top/go.json")).toEqual([]);
    expect(await read("oss/go.json")).toEqual([]);
    expect(await readdir(join(directory, "top"))).toHaveLength(11);
    expect(await readdir(join(directory, "oss"))).toHaveLength(10);
  });

  it("対象のOSSの点と根拠を書く", async () => {
    expect(await read<OssEntry[]>("oss/rust.json")).toEqual([
      {
        repository: "o/z",
        points: round(pointsZ),
        directDependents: 500,
        activity: 4,
        stars: 7,
        unassigned: round(pointsZ / 4),
        hidden: round(pointsZ / 2),
        syncedAt: null,
        partial: true,
      },
    ]);
    expect((await read<OssEntry[]>("oss/php.json")).map((o) => [o.repository, o.partial])).toEqual([
      ["o/x", false],
      ["o/y", false],
    ]);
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

  it("上位は100人まで書く", async () => {
    const logins = Object.fromEntries(Array.from({ length: 101 }, (_, index) => [`user${index}`, 1]));
    const many = {
      ...sampleSnapshot,
      activities: new Map([
        ["o/x", activity("o/x", logins)],
        ["o/y", y],
      ]),
    };
    const target = join(root, "many");

    await exportSite(calculate(many, formula, noOverrides), many.activities, target, true);

    expect(await read("top/all.json", target)).toHaveLength(100);
    expect(await read("top/php.json", target)).toHaveLength(100);
  });

  it("前の書き出しのファイルを残さない", async () => {
    const target = join(root, "replaced");
    await exportSite(result, snapshot.activities, target, true);
    await writeFile(join(target, "old.json"), "{}");

    await exportSite({ ...result, people: [] }, snapshot.activities, target, true);

    expect(await readdir(target)).not.toContain("old.json");
    expect(await search("a", target)).toBeNull();
  });

  it("25MiBを超えるファイルがあれば、前の書き出しを残して失敗にする", async () => {
    const huge = { ...result, unmapped: [pkg({ name: "x".repeat(25 * 1024 * 1024), repository: null })] };

    await expect(exportSite(huge, snapshot.activities, directory, true)).rejects.toThrow("lists.json");

    expect((await read<Lists>("lists.json")).unmapped).toEqual(result.unmapped);
    expect(await readdir(root)).not.toContain("data.tmp");
  });
});

describe("exportSiteCommand", () => {
  /** 改訂番号の付いた結果を保存して、コマンドで書き出す。 */
  async function runCommand(name: string, input: Snapshot) {
    const results = join(root, name);
    const revised = calculate(input, formula, noOverrides, 2);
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
    expect((await search("a", target))!.contributions[0]!.syncedAt).toBe("2026-11-10T00:00:00.000Z");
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
