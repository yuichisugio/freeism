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
  type FakeCommit,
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

const add = (commits: FakeCommit[], scope = vue) =>
  crawlFake(db, [repository(docs, { commits })], { target: scope });
const evaluate = (changes: Partial<Parameters<typeof evaluateTranslations>[0]> = {}) =>
  evaluateTranslations({ database, period: november, target: vue, ...changes });
const oidsOf = ({ contributions }: ReturnType<typeof evaluate>) =>
  contributions.map(({ url }) => url.split("/").at(-1));

describe("翻訳の評価", () => {
  it("翻訳のパスのコミットを、1人1日1件、50点とする", async () => {
    const merged = { associatedPullRequests: { nodes: [{ state: "MERGED" }] } };
    await add([
      commit("second", "2026-11-03T02:00:00Z"),
      commit("first", "2026-11-03T01:00:00Z", merged),
      commit("next", "2026-11-04T01:00:00Z"),
      commit("other-path", "2026-11-05T01:00:00Z", { paths: [".github"] }),
      commit("bot", "2026-11-05T01:00:00Z", { author: { user: user("renovate[bot]") } }),
    ]);
    const result = evaluate();
    expect(oidsOf(result)).toEqual(["first", "next"]);
    expect(result.label).toBe("2026-11");
    expect(result.contributions[0]).toEqual({
      kind: "translation",
      service: "github",
      target: "vue",
      user: "alice",
      userId: String(user("alice").databaseId),
      userUrl: "https://github.com/alice",
      github: "alice",
      url: "https://github.com/vuejs-translations/docs-ja/commit/first",
      date: "2026-11-03T01:00:00Z",
      count: null,
      max: 50,
      degree: 1,
      points: 50,
    });
  });

  it("同じ日に2つのパスを変えても、1件にする", async () => {
    const both = translationsIn("src", "guide");
    await add(
      [
        commit("both", "2026-11-03T01:00:00Z", { paths: ["src", "guide"] }),
        commit("guide", "2026-11-03T02:00:00Z", { paths: ["guide"] }),
        commit("guide-next", "2026-11-04T02:00:00Z", { paths: ["guide"] }),
      ],
      both,
    );
    expect(oidsOf(evaluate({ target: both }))).toEqual(["both", "guide-next"]);
    expect(oidsOf(evaluate())).toEqual(["both"]);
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
