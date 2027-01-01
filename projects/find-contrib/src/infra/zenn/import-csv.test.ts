/** @see ./import-csv.ts */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createClient } from "../common/client.ts";
import { openDatabase } from "../common/database.ts";
import { roundCoverage, unfinishedUnits } from "../common/units.ts";
import { crawlZenn } from "./crawl.ts";
import { importZenn } from "./import-csv.ts";
import { fakeZenn } from "./testing.ts";

const FETCHED_AT = "2026-12-30T01:54:00Z";

let folder: string;
let db: DatabaseSync;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "zenn-import-"));
  db = openDatabase(":memory:", new URL("./schema.sql", import.meta.url));
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  rmSync(folder, { recursive: true });
  vi.restoreAllMocks();
});

// --------------------------------------------------
// データと実行
// --------------------------------------------------

const ARTICLE = {
  article_id: "1",
  liked_count: "9",
  title: "記事1",
  url: "https://zenn.dev/team/articles/slug-1",
  published_at: "2026-11-01T09:00:00.123+09:00",
  article_type: "tech",
  username: "alice",
  publication: "team",
  in_sitemap: "1",
};
const BOOK = {
  book_id: "2",
  liked_count: "8",
  title: "本2",
  url: "https://zenn.dev/bob/books/book-2",
  price: "500",
  published_at: "2026-11-01T09:00:00.123+09:00",
  body_updated_at: "",
  username: "bob",
  bestseller: "1",
  fetched_at: "2026-12-30T23:42:12+09:00",
};
const SCRAP = {
  scrap_id: "3",
  liked_count: "7",
  title: "スクラップ3",
  url: "https://zenn.dev/carol/scraps/scrap-3",
  created_at: "2026-11-01T09:00:00.123+09:00",
  last_comment_created_at: "2026-11-02T09:00:00.123+09:00",
  comments_count: "4",
  closed: "1",
  closed_at: "2026-11-03T09:00:00.123+09:00",
  archived: "0",
  can_others_post: "1",
  username: "carol",
  publication: "",
  topics: "performance frontend",
  fetched_at: "2026-12-31T00:08:21+09:00",
};

/** 行をCSVに書き、パスを返す。 */
function write(name: string, rows: Record<string, string>[]): string {
  const path = join(folder, name);
  const lines = [Object.keys(rows[0]!), ...rows.map((row) => Object.values(row))];
  writeFileSync(path, `\uFEFF${lines.map((line) => `${line.join(",")}\r\n`).join("")}`);
  return path;
}

const run = (articles: Record<string, string>[] = [ARTICLE]) =>
  importZenn({
    db,
    articles: write("articles.csv", articles),
    books: write("books.csv", [BOOK]),
    scraps: write("scraps.csv", [SCRAP]),
    fetchedAt: new Date(FETCHED_AT),
  });

/** 偽のZennから続きを集め、受けたURLを返す。 */
async function crawl(now: string): Promise<string[]> {
  const zenn = fakeZenn({
    sitemap: {
      article: [ARTICLE.url],
      publication: ["https://zenn.dev/p/team"],
      book: [BOOK.url],
    },
    users: { alice: "alice-gh" },
  });
  const client = createClient({ requestsPerSecond: 1e6, fetch: zenn.fetch });
  await crawlZenn({ db, client, topics: ["hono"], topicCount: 0, now: () => new Date(now) });
  return zenn.requests;
}

// --------------------------------------------------
// テスト
// --------------------------------------------------

describe("importZenn", () => {
  it("記事、本、スクラップを、取得したときと同じ形で保存し、ない項目を空にする", async () => {
    await run();
    expect(db.prepare("SELECT * FROM articles").all()).toEqual([
      {
        id: 1,
        url: ARTICLE.url,
        title: "記事1",
        article_type: "tech",
        username: "alice",
        user_id: null,
        publication: "team",
        published_at: "2026-11-01T00:00:00Z",
        body_updated_at: null,
        liked_count: 9,
        comments_count: null,
        bookmarked_count: null,
        body_letters_count: null,
        fetched_at: new Date(FETCHED_AT).toISOString(),
      },
    ]);
    expect(db.prepare("SELECT * FROM books").all()).toEqual([
      {
        id: 2,
        url: BOOK.url,
        title: "本2",
        username: "bob",
        price: 500,
        bestseller: 1,
        published_at: "2026-11-01T00:00:00Z",
        body_updated_at: null,
        liked_count: 8,
      },
    ]);
    expect(db.prepare("SELECT * FROM scraps").all()).toEqual([
      {
        id: 3,
        url: SCRAP.url,
        title: "スクラップ3",
        username: "carol",
        publication: null,
        topics: "performance frontend",
        created_at: "2026-11-01T00:00:00Z",
        last_comment_created_at: "2026-11-02T00:00:00Z",
        closed: 1,
        closed_at: "2026-11-03T00:00:00Z",
        archived: 0,
        can_others_post: 1,
        comments_count: 4,
        liked_count: 7,
      },
    ]);
  });

  it("1つのトランザクションに収まらない数の行も、すべて保存する", async () => {
    await run(
      Array.from({ length: 1001 }, (_, index) => ({ ...ARTICLE, article_id: String(index) })),
    );
    expect(db.prepare("SELECT COUNT(*) AS count FROM articles").get()).toEqual({ count: 1001 });
  });

  it("取り込んだだけで先月までを評価でき、トピックは読んでいないものとする", async () => {
    await run();
    expect(roundCoverage(db).all).toEqual({ from: "", to: "2026-11" });
    expect(unfinishedUnits(db, "topic", ["hono"])).toEqual(["hono"]);
  });

  it("月が変わっても、取り込んだ執筆者と本とスクラップを読まずに、残りだけを読む", async () => {
    await run();
    const requests = await crawl("2027-01-10T00:00:00Z");
    expect(
      requests.filter((url) => /username=|publication_name=|\/books|\/scraps/.test(url)),
    ).toEqual([]);
    expect(db.prepare("SELECT * FROM authors").all()).toEqual([
      { username: "alice", github_username: "alice-gh" },
    ]);
    expect(unfinishedUnits(db, "topic", ["hono"])).toEqual([]);
  });

  it("取得を始めたデータベースには、取り込まない", async () => {
    await run();
    await expect(run()).rejects.toThrow("取り込みません");
  });
});
