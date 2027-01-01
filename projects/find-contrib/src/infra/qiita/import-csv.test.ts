/** @see ./import-csv.ts */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createClient } from "../common/client.ts";
import { openDatabase, upsert } from "../common/database.ts";
import { finishedMonths } from "../common/units.ts";
import type { QiitaItem } from "./api.ts";
import { crawlQiita } from "./crawl.ts";
import { importQiita } from "./import-csv.ts";
import { fakeQiita, item } from "./testing.ts";

let directory: string;
let db: DatabaseSync;
let log: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "qiita-import-"));
  db = openDatabase(":memory:", new URL("./schema.sql", import.meta.url));
  log = vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(directory, { recursive: true });
});

// --------------------------------------------------
// データと実行
// --------------------------------------------------

const alice = { id: "alice", permanent_id: 1, github_login_name: "alice-gh" };
/** プロフィールを読んでいない執筆者。 */
const bob = { id: "bob", permanent_id: 2, github_login_name: null };

const quote = (value: string | number) => `"${String(value).replaceAll('"', '""')}"`;
const csv = (rows: (string | number)[][]) =>
  `\uFEFF${rows.map((row) => `${row.map(quote).join(",")}\r\n`).join("")}`;

/** 記事と執筆者のCSVを書き、偽のQiitaを使って取り込む。 */
async function run(
  items: QiitaItem[],
  { fetchedAt = "2012-06-01T00:00:00Z", online = items } = {},
): Promise<void> {
  const articles = join(directory, "articles.csv");
  const authors = join(directory, "authors.csv");
  const articleRows = items.map((source) => [
    source.id,
    source.title,
    source.url,
    source.user.id,
    source.created_at,
    source.updated_at,
    source.likes_count,
    source.stocks_count,
    source.comments_count,
    source.tags.map(({ name }) => name).join("|"),
    source.organization_url_name ?? "",
    Number(source.slide),
  ]);
  const articleColumns =
    "article_id,title,url,username,created_at,updated_at,likes_count,stocks_count,comments_count,tags,organization,slide";
  writeFileSync(articles, csv([articleColumns.split(","), ...articleRows]));
  writeFileSync(
    authors,
    csv([
      ["username", "permanent_id", "github_login_name", "profile_fetched"],
      ["alice", 1, "alice-gh", 1],
      ["bob", 2, "", 0],
      ["carol", 3, "", 0],
    ]),
  );
  const client = createClient({
    requestsPerSecond: 1e6,
    fetch: fakeQiita({ items: online }).fetch,
  });
  await importQiita({ db, client, articles, authors, fetchedAt: new Date(fetchedAt) });
}

/** 読む日の数だけ記事を返す偽のQiitaで、fromからtoまでを取得し、読んだ月を返す。 */
async function crawledMonths(from: string, to: string): Promise<string[]> {
  const { fetch, requests } = fakeQiita({});
  const client = createClient({ requestsPerSecond: 1e6, fetch });
  await crawlQiita({ db, client, period: { all: false, from, to } });
  const days = requests.map((url) => new URL(url).searchParams.get("query")!.slice(10, 17));
  return [...new Set(days)];
}

const count = (table: string) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()!.n;

describe("importQiita", () => {
  it("記事、タグ、執筆者を、取得したときと同じ形で保存する", async () => {
    const source = item("a", "2011-09-16T12:00:00+09:00", {
      title: '改行\nと"引用符"、カンマ,',
      updated_at: "2011-10-01T12:00:00+09:00",
      likes_count: 9,
      stocks_count: 3,
      comments_count: 2,
      slide: true,
      tags: [{ name: "Next.js" }, { name: "Ruby" }],
      user: alice,
    });
    await run([source]);

    expect(db.prepare("SELECT * FROM articles").all()).toEqual([
      {
        id: source.id,
        url: source.url,
        title: source.title,
        username: "alice",
        user_id: 1,
        organization: null,
        slide: 1,
        published_at: "2011-09-16T03:00:00Z",
        updated_at: "2011-10-01T03:00:00Z",
        liked_count: 9,
        stocks_count: 3,
        comments_count: 2,
        fetched_at: "2012-06-01T00:00:00.000Z",
      },
    ]);
    expect(db.prepare("SELECT topic FROM article_topics ORDER BY topic").all()).toEqual([
      { topic: "next.js" },
      { topic: "ruby" },
    ]);
    expect(db.prepare("SELECT * FROM authors").all()).toEqual([
      { username: "alice", github_username: "alice-gh" },
    ]);
  });

  it("1つのトランザクションに収まらない数の記事も、すべて保存する", async () => {
    const items = Array.from({ length: 1001 }, (_, index) =>
      item(String(index), "2011-09-20T00:00:00Z", { user: alice }),
    );
    await run(items);
    expect(count("articles")).toBe(1001);
  });

  it("プロフィールのない執筆者のGitHub名は、分かっていれば残し、なければ空にする", async () => {
    // 並びは、公開した順とは限らない。
    const carol = { id: "carol", permanent_id: 3, github_login_name: null };
    upsert(db, "authors", { username: "bob", github_username: "bob-gh" });
    await run([
      item("c", "2011-11-20T00:00:00Z", { user: carol }),
      item("a", "2011-09-20T00:00:00Z", { user: alice }),
      item("b", "2011-10-20T00:00:00Z", { user: bob }),
    ]);

    expect(finishedMonths(db)).toEqual(["2011-09", "2011-10", "2011-11"]);
    expect(await crawledMonths("2011-09", "2011-11")).toEqual([]);
    expect(db.prepare("SELECT * FROM authors ORDER BY username").all()).toEqual([
      { username: "alice", github_username: "alice-gh" },
      { username: "bob", github_username: "bob-gh" },
      { username: "carol", github_username: null },
    ]);
  });

  it("取得した日時に終わっていなかった月は、終わったことにしない", async () => {
    const items = ["2011-09-20", "2011-10-20", "2011-11-20"].map((date, index) =>
      item(String(index), `${date}T00:00:00Z`, { user: alice }),
    );
    await run(items, { fetchedAt: "2011-10-31T23:59:59Z" });
    expect(finishedMonths(db)).toEqual(["2011-09"]);
    expect(log.mock.calls.flat().join("\n")).toContain(
      "取得した日時に終わっていなかったため、飛ばした月: 2011-10、2011-11",
    );
  });

  it("すでに終わっている月の記事を、古い数で上書きしない", async () => {
    const at = "2011-09-20T00:00:00Z";
    const { fetch } = fakeQiita({ items: [item("a", at, { likes_count: 10, user: alice })] });
    const client = createClient({ requestsPerSecond: 1e6, fetch });
    await crawlQiita({ db, client, period: { all: false, from: "2011-09", to: "2011-09" } });

    await run([
      item("a", at, { likes_count: 1, user: alice }),
      item("b", "2011-10-20T00:00:00Z", { user: alice }),
    ]);

    expect(db.prepare("SELECT liked_count FROM articles ORDER BY id").all()).toEqual([
      { liked_count: 10 },
      { liked_count: 0 },
    ]);
    expect(finishedMonths(db)).toEqual(["2011-09", "2011-10"]);
  });

  it("検索の件数より1%を超えて少ない月を飛ばし、表示する", async () => {
    /** 1か月に100件の記事を作る。 */
    const hundred = (month: string) =>
      Array.from({ length: 100 }, (_, index) =>
        item(`${month.slice(-2)}${index}`, `${month}-20T00:00:00Z`, { user: alice }),
      );
    const [september, october] = [hundred("2011-09"), hundred("2011-10")];

    await run([...september.slice(2), ...october.slice(1)], { online: [...september, ...october] });

    expect(finishedMonths(db)).toEqual(["2011-10"]);
    expect(count("articles")).toBe(99);
    expect(log.mock.calls.flat().join("\n")).toContain(
      "CSVの記事が足りないため、飛ばした月: 2011-09",
    );
  });

  it("月の終わりに当たる、日本時間で翌月1日の記事が足りないときも飛ばす", async () => {
    const saved = item("a", "2011-09-20T00:00:00Z", { user: alice });
    const missing = item("b", "2011-10-01T05:00:00+09:00", { user: alice });
    await run([saved], { online: [saved, missing] });
    expect(finishedMonths(db)).toEqual([]);
  });

  it("CSVのあとで削除された記事があっても、取り込む", async () => {
    const items = ["a", "b"].map((id) => item(id, "2011-09-20T00:00:00Z", { user: alice }));
    await run(items, { online: items.slice(1) });
    expect(finishedMonths(db)).toEqual(["2011-09"]);
  });
});
