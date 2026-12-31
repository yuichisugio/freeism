/** @see ./count.ts */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { createClient } from "../common/client.ts";
import { openDatabase, upsert } from "../common/database.ts";
import { countBookmarks } from "./count.ts";

const ZENN_SCHEMA = new URL("../zenn/schema.sql", import.meta.url);
const RANGE = { since: "2026-11-01T00:00:00Z", until: "2026-12-01T00:00:00Z" };
const NOW = new Date("2026-12-31T00:00:00Z");

let directory: string;
let articleDatabase: string;
let articles: DatabaseSync;
let db: DatabaseSync;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "hatena-"));
  articleDatabase = join(directory, "zenn.db");
  articles = openDatabase(articleDatabase, ZENN_SCHEMA);
  db = openDatabase(join(directory, "hatena-bookmark.db"), new URL("./schema.sql", import.meta.url));
});
afterEach(() => {
  articles.close();
  db.close();
  rmSync(directory, { recursive: true });
});

// --------------------------------------------------
// データと実行
// --------------------------------------------------

const urlOf = (id: number) => `https://zenn.dev/writer/articles/slug-${id}`;

/** 記事を1件足す。 */
function addArticle(id: number, publishedAt = "2026-11-15T00:00:00Z") {
  upsert(articles, "articles", {
    id,
    url: urlOf(id),
    title: `記事${id}`,
    article_type: "tech",
    username: "writer",
    user_id: 1,
    publication: null,
    published_at: publishedAt,
    body_updated_at: null,
    liked_count: 0,
    comments_count: 0,
    bookmarked_count: 0,
    body_letters_count: 100,
    fetched_at: NOW.toISOString(),
  });
}

/**
 * 偽のはてなブックマークと、通信ごとに頼まれたURLの記録を返す。
 * respondは、何回目の通信かと頼まれたURLから応答を作る。
 */
function fakeHatena(
  respond = (_nth: number, urls: string[]): Response =>
    Response.json(Object.fromEntries(urls.map((url) => [url, 3]))),
) {
  const requests: string[][] = [];
  const client = createClient({
    requestsPerSecond: Infinity,
    sleep: async () => {},
    fetch: async (input) => {
      const url = new URL(String(input));
      expect(url.origin + url.pathname).toBe("https://bookmark.hatenaapis.com/count/entries");
      const urls = url.searchParams.getAll("url");
      requests.push(urls);
      return respond(requests.length, urls);
    },
  });
  return { client, requests };
}

const count = (hatena: ReturnType<typeof fakeHatena>) =>
  countBookmarks({ db, articleDatabase, client: hatena.client, range: RANGE, now: () => NOW });

const saved = () =>
  db
    .prepare("SELECT url, count, fetched_at FROM bookmarks")
    .all()
    .map((row) => ({ ...row }));

// --------------------------------------------------
// テスト
// --------------------------------------------------

describe("countBookmarks", () => {
  it("期間の記事を50件ずつ読み、件数を保存する", async () => {
    for (let id = 1; id <= 51; id++) addArticle(id);
    addArticle(100, "2026-10-31T23:59:59Z");
    addArticle(101, "2026-12-01T00:00:00Z");
    const hatena = fakeHatena();

    expect(await count(hatena)).toBe(51);
    expect(hatena.requests.map((urls) => urls.length)).toEqual([50, 1]);
    expect(hatena.requests.flat()).not.toContain(urlOf(100));
    expect(hatena.requests.flat()).not.toContain(urlOf(101));
    expect(saved()).toHaveLength(51);
    expect(saved()[0]).toEqual({ url: urlOf(1), count: 3, fetched_at: NOW.toISOString() });
  });

  it("読んだ記事は読み直さず、あとから増えた記事だけを読む", async () => {
    addArticle(1);
    await count(fakeHatena());
    addArticle(2);
    const hatena = fakeHatena();

    expect(await count(hatena)).toBe(1);
    expect(hatena.requests).toEqual([[urlOf(2)]]);
  });

  it("途中で止まったあとに動かすと、残りだけを読む", async () => {
    // 公開日の順を、IDの順にする。
    for (let id = 1; id <= 51; id++) {
      addArticle(id, `2026-11-01T00:00:${String(id).padStart(2, "0")}Z`);
    }
    const broken = fakeHatena((nth, urls) =>
      nth === 1
        ? Response.json(Object.fromEntries(urls.map((url) => [url, 3])))
        : new Response(null, { status: 500 }),
    );
    await expect(count(broken)).rejects.toThrow("500");
    expect(saved()).toHaveLength(50);
    const hatena = fakeHatena();

    await count(hatena);
    expect(hatena.requests).toEqual([[urlOf(51)]]);
  });

  it("応答に頼んだURLがなければ、0件とみなさずにエラーで終わる", async () => {
    addArticle(1);
    addArticle(2);
    const hatena = fakeHatena(() => Response.json({ [urlOf(1)]: 0 }));

    await expect(count(hatena)).rejects.toThrow(urlOf(2));
    expect(saved()).toEqual([]);
  });
});
