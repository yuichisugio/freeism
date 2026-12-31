/** @see ./count.ts */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createClient } from "../common/client.ts";
import { openDatabase, upsert } from "../common/database.ts";
import { saveItems } from "../qiita/store.ts";
import { item } from "../qiita/testing.ts";
import { countBookmarks } from "./count.ts";

const ZENN_SCHEMA = new URL("../zenn/schema.sql", import.meta.url);
const RANGE = { since: "2026-11-01T00:00:00Z", until: "2026-12-01T00:00:00Z" };
const NOW = new Date("2026-12-31T00:00:00Z");

let directory: string;
let articleDatabase: string;
let articles: DatabaseSync;
let db: DatabaseSync;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  directory = mkdtempSync(join(tmpdir(), "hatena-"));
  articleDatabase = join(directory, "zenn.db");
  articles = openDatabase(articleDatabase, ZENN_SCHEMA);
  db = openDatabase(
    join(directory, "hatena-bookmark.db"),
    new URL("./schema.sql", import.meta.url),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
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

/** 公開日の順がIDの順になる記事を、1からlengthまで足す。 */
function addOrderedArticles(length: number) {
  for (let id = 1; id <= length; id++) {
    addArticle(id, new Date(Date.UTC(2026, 10, 1, 0, 0, id)).toISOString().replace(".000", ""));
  }
}

const countsOf = (urls: string[]) => Response.json(Object.fromEntries(urls.map((url) => [url, 3])));
const serverError = () => new Response(null, { status: 500 });

/**
 * 偽のはてなブックマークと、通信ごとに頼まれたURLの記録を返す。
 * respondは、何回目の通信かと頼まれたURLから応答を作る。
 */
function fakeHatena(respond = (_nth: number, urls: string[]): Response => countsOf(urls)) {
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

const count = (
  hatena: ReturnType<typeof fakeHatena>,
  { now = NOW, refreshBefore }: { now?: Date; refreshBefore?: string } = {},
) =>
  countBookmarks({
    db,
    articleDatabase,
    client: hatena.client,
    range: RANGE,
    refreshBefore,
    now: () => now,
  });

const saved = () =>
  db
    .prepare("SELECT url, count, fetched_at FROM bookmarks")
    .all()
    .map((row) => ({ ...row }));

// --------------------------------------------------
// テスト
// --------------------------------------------------

describe("countBookmarks", () => {
  it("読み直しでは、日時より前に読んだ件数だけを、もう一度読む", async () => {
    addArticle(1);
    await count(fakeHatena());
    const options = {
      now: new Date("2027-01-10T00:00:00Z"),
      refreshBefore: "2027-01-05T00:00:00.000Z",
    };
    const more = (_nth: number, urls: string[]) =>
      Response.json(Object.fromEntries(urls.map((url) => [url, 8])));
    expect(await count(fakeHatena(more), options)).toBe(1);
    expect(saved()).toMatchObject([{ count: 8 }]);
    expect(await count(fakeHatena(more), options)).toBe(0);
  });

  it("期間の記事を50件ずつ読み、件数を保存する", async () => {
    addArticle(1, RANGE.since);
    for (let id = 2; id <= 51; id++) addArticle(id);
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

  it("Qiitaのデータベースの記事も読む", async () => {
    const path = join(directory, "qiita.db");
    const qiita = openDatabase(path, new URL("../qiita/schema.sql", import.meta.url));
    const article = item("a", "2026-11-15T00:00:00Z");
    saveItems(qiita, [article], NOW.toISOString());
    qiita.close();
    const { client } = fakeHatena();

    expect(await countBookmarks({ db, articleDatabase: path, client, range: RANGE })).toBe(1);
    expect(saved()).toMatchObject([{ url: article.url, count: 3 }]);
  });

  it("読んだ記事は読み直さず、あとから増えた記事だけを読む", async () => {
    addArticle(1);
    await count(fakeHatena());
    addArticle(2);
    const hatena = fakeHatena();

    expect(await count(hatena)).toBe(1);
    expect(hatena.requests).toEqual([[urlOf(2)]]);
  });

  it("読めない50件は飛ばして残りを保存し、もう一度動かすと飛ばした分だけを読む", async () => {
    addOrderedArticles(101);
    const broken = fakeHatena((_nth, urls) =>
      urls.includes(urlOf(51)) ? serverError() : countsOf(urls),
    );

    await expect(count(broken)).rejects.toThrow("同じコマンド");
    expect(saved()).toHaveLength(51);
    expect(console.error).toHaveBeenCalledOnce();
    const message = String(vi.mocked(console.error).mock.calls[0]);
    expect(message).toContain("51〜100件目");
    expect(message).toContain("500");
    expect(message.length).toBeLessThan(200);

    const hatena = fakeHatena();
    expect(await count(hatena)).toBe(50);
    expect(hatena.requests).toHaveLength(1);
    expect(hatena.requests[0]![0]).toBe(urlOf(51));
  });

  it("5回分が続けて読めなければ、そこで止まる", async () => {
    addOrderedArticles(301);
    const broken = fakeHatena(serverError);

    await expect(count(broken)).rejects.toThrow("続けて");
    expect(new Set(broken.requests.map((urls) => urls[0])).size).toBe(5);
  });

  it("応答に頼んだURLがなければ、0件とみなさずにエラーで終わる", async () => {
    addArticle(1);
    addArticle(2);
    const hatena = fakeHatena(() => Response.json({ [urlOf(1)]: 0 }));

    await expect(count(hatena)).rejects.toThrow(urlOf(2));
    expect(saved()).toEqual([]);
  });
});
