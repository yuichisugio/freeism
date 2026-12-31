/** @see ./evaluate.ts */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { openDatabase } from "../../infra/common/database.ts";
import type { Period } from "../../infra/common/period.ts";
import { target } from "../../infra/common/testing.ts";
import {
  commit,
  crawlFake,
  type FakePullRequest,
  pullRequest,
  repository,
  user,
} from "../../infra/github/testing.ts";
import { evaluateTranslations } from "./evaluate.ts";

let directory: string;
let database: string;
let db: DatabaseSync;
let log: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "find-contrib-"));
  database = join(directory, "github.db");
  db = openDatabase(database, new URL("../../infra/github/schema.sql", import.meta.url));
  log = vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  db.close();
  rmSync(directory, { recursive: true });
  vi.restoreAllMocks();
});

const november: Period = { all: false, from: "2026-11", to: "2026-11" };
const docs = "vuejs-translations/docs-ja";
const translationsIn = (...paths: string[]) =>
  target({ name: "vue", translations: paths.map((path) => ({ repository: docs, path })) });
const vue = translationsIn("src");

const add = (pullRequests: FakePullRequest[], scope = vue) =>
  crawlFake(
    db,
    [
      repository(docs, {
        pullRequests,
        // 原文から取り込んだコミットと、PRをマージしたコミット。
        commits: [
          commit("upstream", "2026-11-02T00:00:00Z", { author: { user: user("evan") } }),
          commit("merge", "2026-11-03T00:00:00Z", {
            parents: { totalCount: 2 },
            author: { user: user("maintainer") },
          }),
        ],
      }),
    ],
    { target: scope },
  );
const evaluate = (changes: Partial<Parameters<typeof evaluateTranslations>[0]> = {}) =>
  evaluateTranslations({ database, period: november, target: vue, ...changes });
const numbersOf = ({ contributions }: ReturnType<typeof evaluate>) =>
  contributions.map(({ url }) => Number(url.split("/").at(-1)));

describe("翻訳の評価", () => {
  it("翻訳のパスのファイルを変えたPRを、マージされた1日ごとに1人1件、50点とする", async () => {
    await add([
      pullRequest(1, "2026-11-03T01:00:00Z"),
      pullRequest(2, "2026-11-03T02:00:00Z"),
      pullRequest(3, "2026-11-03T03:00:00Z", { author: user("bob") }),
      pullRequest(4, "2026-11-04T00:00:00Z", { files: [".github/ci.yml"] }),
      pullRequest(5, "2026-11-05T00:00:00Z", { author: user("Copilot", "Bot") }),
      pullRequest(6, "2026-12-01T00:00:00Z"),
    ]);
    const result = evaluate();
    expect(numbersOf(result)).toEqual([1, 3]);
    expect(result.label).toBe("2026-11");
    expect(result.contributions[0]).toEqual({
      kind: "translation",
      service: "github",
      target: "vue",
      user: "alice",
      userId: String(user("alice").databaseId),
      userUrl: "https://github.com/alice",
      github: "alice",
      url: "https://github.com/vuejs-translations/docs-ja/pull/1",
      date: "2026-11-03T01:00:00Z",
      count: null,
      max: 50,
      degree: 1,
      points: 50,
    });
  });

  it("urlとdateは、その日に最初にマージされた、翻訳のPRのものにする", async () => {
    await add([
      pullRequest(1, "2026-11-03T23:59:59Z"),
      pullRequest(2, "2026-11-03T02:00:00Z"),
      pullRequest(3, "2026-11-03T01:00:00Z", { files: [".github/ci.yml"] }),
      pullRequest(4, "2026-11-04T00:00:00Z"),
    ]);
    const result = evaluate();
    expect(numbersOf(result)).toEqual([2, 4]);
    expect(result.contributions[0]!.date).toBe("2026-11-03T02:00:00Z");
  });

  it("同じ日でも、リポジトリが違えば別の1件にする", async () => {
    const both = target({
      name: "vue",
      translations: [docs, "vuejs-translations/docs-ko"].map((repository) => ({
        repository,
        path: "src",
      })),
    });
    await crawlFake(
      db,
      both.translations.map(({ repository: name }, index) =>
        repository(name, { pullRequests: [pullRequest(index + 1, "2026-11-03T01:00:00Z")] }),
      ),
      { target: both },
    );
    expect(numbersOf(evaluate({ target: both }))).toEqual([1, 2]);
  });

  it("2つのパスのファイルを変えたPRも、1件にする", async () => {
    const both = translationsIn("src", "guide");
    await add(
      [
        pullRequest(1, "2026-11-03T01:00:00Z", { files: ["src/index.md", "guide/index.md"] }),
        pullRequest(2, "2026-11-04T01:00:00Z", { files: ["guide/index.md"] }),
      ],
      both,
    );
    expect(numbersOf(evaluate({ target: both }))).toEqual([1, 2]);
    expect(numbersOf(evaluate())).toEqual([1]);
  });

  it("読んでいないパスがあれば、取得のコマンドを表示する", async () => {
    await add([]);
    expect(() => evaluate({ target: translationsIn("src", "guide") })).toThrow(
      "node src/infra/github/fetch.ts --month 2026-11 --target {対象のファイル}",
    );
  });

  it("対象がなければエラーにし、translationsが空なら、その旨を表示して0件にする", () => {
    expect(() => evaluate({ target: null })).toThrow("--target");
    expect(() => evaluate({ target: null, minStars: "100" })).toThrow("--target");
    expect(evaluate({ target: target() })).toEqual({ contributions: [], label: "2026-11" });
    expect(log).toHaveBeenCalledExactlyOnceWith(
      "対象のファイルのtranslationsが空のため、0件になります。",
    );
  });
});
