/** @see ./crawl.ts */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createClient } from "../common/client.ts";
import { CommandError } from "../common/command.ts";
import { openDatabase } from "../common/database.ts";
import { target } from "../common/testing.ts";
import { clientOptions } from "./api.ts";
import { crawlGithubDependencies } from "./crawl.ts";
import { readDependencies, readRepositories } from "./source.ts";
import { dependency, type FakeRepository, fakeGithub } from "./testing.ts";

let directory: string;
let database: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "github-dependencies-"));
  database = join(directory, "github-dependencies.db");
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
  vi.restoreAllMocks();
});

/** 偽のGitHubを読み、受けた問い合わせを返す。 */
async function crawl(
  repositories: FakeRepository[],
  {
    names = ["honojs/hono"],
    now = "2026-12-05T00:00:00Z",
    refreshBefore,
    pageSize,
  }: { names?: string[]; now?: string; refreshBefore?: string; pageSize?: number } = {},
) {
  const { fetch, requests } = fakeGithub(repositories, pageSize);
  const db = openDatabase(database, new URL("./schema.sql", import.meta.url));
  try {
    await crawlGithubDependencies({
      db,
      client: createClient({ ...clientOptions("token", 1e6), fetch, sleep: async () => {} }),
      repositories: names,
      refreshBefore,
      now: () => new Date(now),
    });
  } finally {
    db.close();
  }
  return requests;
}

/** 保存した依存を、「パス 管理ツール:名前 依存先」の文字列で返す。 */
const saved = (name = "honojs/hono") =>
  readDependencies(database, [name]).dependencies.map(
    ({ path, manager, package: packageName, repository }) =>
      `${path} ${manager}:${packageName} ${repository}`,
  );

const hono = (manifests: FakeRepository["manifests"], stars = 100): FakeRepository => ({
  name: "honojs/hono",
  stars,
  manifests,
});

describe("crawlGithubDependencies", () => {
  it("スター数と、ファイルごとの直接の依存を保存する", async () => {
    await crawl([
      hono({
        "package.json": [dependency("esbuild", "evanw/esbuild"), dependency("private-tool")],
        "Cargo.toml": [dependency("serde", "serde-rs/serde", { packageManager: "RUST" })],
      }),
    ]);

    expect(
      readRepositories(database, target({ repositories: ["honojs/hono"] }), "2026-11"),
    ).toEqual([{ name: "honojs/hono", stars: 100 }]);
    expect(saved()).toEqual([
      "Cargo.toml crates:serde serde-rs/serde",
      "package.json npm:esbuild evanw/esbuild",
      "package.json npm:private-tool null",
    ]);
  });

  it("lockファイルと、間接の依存を除く", async () => {
    await crawl([
      hono({
        "package.json": [
          dependency("esbuild"),
          dependency("indirect", null, { relationship: "transitive" }),
        ],
        "pnpm-lock.yaml": [dependency("locked")],
        "rust/Cargo.lock": [dependency("locked")],
        ".github/workflows/ci.yml": [
          dependency("actions/checkout", "actions/checkout", {
            packageManager: "ACTIONS",
            relationship: "unknown",
          }),
        ],
      }),
    ]);

    expect(saved()).toEqual([
      ".github/workflows/ci.yml actions:actions/checkout actions/checkout",
      "package.json npm:esbuild null",
    ]);
  });

  it("ファイルと依存の一覧を、続きの位置をたどって読む", async () => {
    const many = ["a", "b", "c", "d", "e"].map((name) => dependency(name));
    await crawl(
      [hono({ "package.json": many, "docs/package.json": many, "x/package.json": many })],
      {
        pageSize: 2,
      },
    );

    expect(saved()).toHaveLength(15);
  });

  it("同じファイルに同じパッケージが2回書かれていたら、1件にする", async () => {
    await crawl([hono({ "package.json": [dependency("react"), dependency("react")] })]);

    expect(saved()).toHaveLength(1);
  });

  it("名前を変えたリポジトリを、前の名前でも今の名前でも引ける", async () => {
    await crawl([{ ...hono({}), oldName: "yusukebe/hono" }], { names: ["yusukebe/hono"] });

    for (const name of ["yusukebe/hono", "honojs/hono"]) {
      expect(readRepositories(database, target({ repositories: [name] }), "2026-11")).toEqual([
        { name: "honojs/hono", stars: 100 },
      ]);
    }
  });

  it("今の月に読んだリポジトリは、読み直さない", async () => {
    await crawl([hono({})]);

    expect(await crawl([hono({})], { now: "2026-12-31T00:00:00Z" })).toEqual([]);
    expect(await crawl([hono({})], { now: "2027-01-01T00:00:00Z" })).not.toEqual([]);
  });

  it("読み直したら、スター数を上書きし、依存をすべて入れ替える", async () => {
    await crawl([hono({ "package.json": [dependency("old")] })]);
    await crawl([hono({ "package.json": [dependency("new")] }, 200)], {
      refreshBefore: "2026-12-05T00:00:01.000Z",
      now: "2026-12-06T00:00:00Z",
    });

    expect(saved()).toEqual(["package.json npm:new null"]);
    expect(
      readRepositories(database, target({ repositories: ["honojs/hono"] }), "2026-11")[0]!.stars,
    ).toBe(200);
  });

  it("見つからないリポジトリがあれば、ほかを保存してから、名前を示すエラーを投げる", async () => {
    const run = crawl([hono({})], { names: ["no/such", "honojs/hono", "no/other"] });

    await expect(run).rejects.toThrow(CommandError);
    await expect(run).rejects.toThrow(/no\/such、no\/other/);
    expect(
      readRepositories(database, target({ repositories: ["honojs/hono"] }), "2026-11"),
    ).toHaveLength(1);
  });
});
