/** @see ./evaluate.ts */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { openDatabase, upsert } from "../../infra/common/database.ts";
import { daysInMonths, type Period } from "../../infra/common/period.ts";
import { target } from "../../infra/common/testing.ts";
import type { DevToArticle } from "../../infra/dev-to/api.ts";
import { saveArticles } from "../../infra/dev-to/store.ts";
import { article } from "../../infra/dev-to/testing.ts";
import { evaluateArticles } from "../common/article-evaluation.ts";
import { devToEvaluation } from "./evaluate.ts";

const FETCHED_AT = "2026-12-02T00:00:00.000Z";
const month: Period = { all: false, from: "2026-11", to: "2026-11" };

let directory: string;
let database: string;
let devTo: DatabaseSync;
let log: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "find-contrib-"));
  database = join(directory, "dev-to.db");
  devTo = openDatabase(database, new URL("../../infra/dev-to/schema.sql", import.meta.url));
  log = vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  devTo.close();
  rmSync(directory, { recursive: true });
  vi.restoreAllMocks();
});

// --------------------------------------------------
// データと実行
// --------------------------------------------------

/** 読み終えた単位を記録する。 */
function finish(kind: "day" | "tag", names: string[]): void {
  for (const name of names) {
    upsert(devTo, "units", { kind, name, status: "done", fetched_at: FETCHED_AT });
  }
}

/** 2026年11月の記事を1件保存する。 */
const addArticle = (id: number, changes: Partial<DevToArticle> = {}) =>
  saveArticles(devTo, [article(id, "2026-11-03T01:00:00Z", changes)], FETCHED_AT);

/** 作ったデータベースを、リアクションだけで評価する。 */
const evaluate = (changes: Partial<Parameters<typeof evaluateArticles>[1]> = {}) =>
  evaluateArticles(devToEvaluation, {
    database,
    bookmarkDatabase: null,
    period: month,
    target: null,
    ...changes,
  });

const TAGGED = { tag_list: ["hono"] };
const hono = target({ devToTags: ["Hono"], keywords: ["Hono"] });

describe("dev.toの記事の評価", () => {
  it("リアクション9の記事を75点とし、執筆者のページとGitHub名を添える", () => {
    finish("day", daysInMonths("2026-11", "2026-11"));
    const user = { username: "alice", github_username: "alice-gh" };
    addArticle(1, { public_reactions_count: 9, user });
    addArticle(2);

    expect(evaluate().contributions).toMatchObject([
      {
        kind: "article",
        service: "dev-to",
        user: "alice",
        userId: null,
        userUrl: "https://dev.to/alice",
        github: "alice-gh",
        url: "https://dev.to/alice/article-1",
        date: "2026-11-03T01:00:00Z",
        count: 9,
        points: 75,
      },
      { user: "bob", github: null, count: 0, points: 0 },
    ]);
  });

  it("タグだけを取得した月は、対象があれば評価し、なければ足りない月とみなす", () => {
    finish("tag", ["hono"]);
    addArticle(1, TAGGED);
    addArticle(2);

    const { contributions, label } = evaluate({ period: { all: true }, target: hono });
    expect(contributions.map(({ url }) => url)).toEqual(["https://dev.to/bob/article-1"]);
    expect(label).toBe("全期間（〜2026-11）");
    expect(() => evaluate()).toThrow(
      "データが足りない月があります: 2026-11\n先に取得してください: node src/infra/dev-to/fetch.ts --month 2026-11",
    );
  });

  it("すべてを取得した月は、タグを取得していなくても、対象を評価できる", () => {
    finish("day", daysInMonths("2026-11", "2026-11"));
    addArticle(1, TAGGED);
    addArticle(2, { title: "Build an API with Hono" });
    addArticle(3);
    expect(evaluate({ target: hono }).contributions).toHaveLength(2);
  });

  it("ブックマークの取得を、--targetを付けて案内する", () => {
    finish("tag", ["hono"]);
    const bookmarkDatabase = join(directory, "none.db");
    expect(() => evaluate({ target: hono, bookmarkDatabase })).toThrow(
      "node src/infra/hatena-bookmark/fetch.ts --service dev-to --month 2026-11 --target {対象のファイル}",
    );
  });

  it("タグとkeywordsが空なら、データベースがなくても、その旨を表示して0件にする", () => {
    const result = evaluate({ database: join(directory, "none.db"), target: target() });
    expect(result).toEqual({ contributions: [], label: "2026-11" });
    expect(log).toHaveBeenCalledExactlyOnceWith(
      "対象のファイルのdevToTagsとkeywordsが空のため、0件になります。",
    );
  });
});
