/** @see ./crawl.ts */
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createClient, type Client } from "../common/client.ts";
import { openDatabase } from "../common/database.ts";
import { coveredMonth } from "../common/units.ts";
import type { ZennArticle } from "./api.ts";
import { crawlZenn } from "./crawl.ts";
import { fakeZenn, type FakeZenn } from "./testing.ts";

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

// --------------------------------------------------
// データと実行
// --------------------------------------------------

/** 記事を1件作る。 */
function article(id: number, username: string, extra: Partial<ZennArticle> = {}): ZennArticle {
  const owner = extra.publication?.name ?? username;
  return {
    id,
    path: `/${owner}/articles/slug-${id}`,
    title: `記事${id}`,
    article_type: "tech",
    published_at: "2026-11-01T09:00:00.000+09:00",
    body_updated_at: null,
    liked_count: id,
    comments_count: 0,
    bookmarked_count: 0,
    body_letters_count: 100,
    user: { id: username.length, username },
    publication: null,
    ...extra,
  };
}

const urlOf = (item: ZennArticle) => `https://zenn.dev${item.path}`;
const userUrl = (name: string) => `https://zenn.dev/${name}`;
const publicationUrl = (name: string) => `https://zenn.dev/p/${name}`;
const articles = (count: number, username: string, firstId = 1) =>
  Array.from({ length: count }, (_, index) => article(firstId + index, username));

/** サイトマップには、記事かPublicationが少なくとも1つずつ要る。 */
function withSitemap(data: FakeZenn): FakeZenn {
  return {
    ...data,
    sitemap: {
      article: (data.articles ?? []).slice(0, 1).map(urlOf),
      publication: [publicationUrl("team")],
      ...data.sitemap,
    },
  };
}

const open = () => openDatabase(":memory:", new URL("./schema.sql", import.meta.url));

/** 待たずに通信するクライアントを作る。 */
const clientOf = (zenn: { fetch: typeof fetch }) =>
  createClient({ requestsPerSecond: Infinity, fetch: zenn.fetch, sleep: async () => {} });

/** 偽のZennを最後まで読む。 */
async function crawl(
  db: DatabaseSync,
  zenn: { fetch: typeof fetch },
  { topics = [] as string[], topicCount = 1500, client = clientOf(zenn) } = {},
) {
  await crawlZenn({
    db,
    client,
    topics,
    topicCount,
    now: () => new Date("2026-12-31T00:00:00Z"),
  });
}

const rows = (db: DatabaseSync, sql: string) =>
  db
    .prepare(sql)
    .all()
    .map((row) => ({ ...row }));
const unit = (db: DatabaseSync, kind: string, name: string) =>
  db.prepare("SELECT status FROM units WHERE kind = ? AND name = ?").get(kind, name);
const articlesOf = (db: DatabaseSync, username: string) =>
  rows(db, "SELECT id, username FROM articles ORDER BY id").filter(
    (row) => row.username === username,
  );

// --------------------------------------------------
// テスト
// --------------------------------------------------

describe("crawlZenn", () => {
  it("サイトマップにない執筆者も、トピックの一覧から見つけて全記事を読む", async () => {
    const db = open();
    // 全体の一覧に出ない数の記事を新しい側に置いて、トピックの一覧だけで見つかるようにする。
    const newer = articles(10_000, "busy", 1000).map((item) => ({
      ...item,
      published_at: "2026-12-01T00:00:00Z",
    }));
    const data = withSitemap({
      articles: [...newer, article(1, "hidden"), article(2, "hidden")],
      topics: { hono: [1] },
    });
    await crawl(db, fakeZenn(data));
    expect(articlesOf(db, "hidden").map((row) => row.id)).toEqual([1, 2]);
  });

  it("1件ずつ読んで初めて分かった執筆者の記事も、同じ実行で最後まで読む", async () => {
    const db = open();
    // zoeの記事は、全体の一覧の上限より古くして、zoeの一覧でだけ読めるようにする。
    const newer = articles(10_000, "busy", 1000).map((item) => ({
      ...item,
      published_at: "2026-12-01T00:00:00Z",
    }));
    const single = article(2, "zoe", { publication: { name: "team" } });
    const data = withSitemap({
      articles: [...newer, article(1, "zoe")],
      unlisted: [single],
      sitemap: { article: [urlOf(single)] },
    });
    await crawl(db, fakeZenn(data));
    expect(articlesOf(db, "zoe").map((row) => row.id)).toEqual([1, 2]);
    expect(rows(db, "SELECT kind, name FROM units WHERE fetched_at IS NULL")).toEqual([]);
  });

  it("Publicationの記事は、執筆者の名前と、PublicationのURLで保存する", async () => {
    const db = open();
    const item = article(1, "alice", { publication: { name: "team" } });
    await crawl(db, fakeZenn(withSitemap({ articles: [item] })));
    expect(rows(db, "SELECT url, username, publication FROM articles")).toEqual([
      { url: "https://zenn.dev/team/articles/slug-1", username: "alice", publication: "team" },
    ]);
    expect(unit(db, "publication", "team")).toMatchObject({ status: "done" });
    expect(unit(db, "author", "alice")).toMatchObject({ status: "done" });
    expect(unit(db, "author", "team")).toBeUndefined();
  });

  it("公開日をUTCで保存し、本文と表示名を残さない", async () => {
    const db = open();
    const item = {
      ...article(1, "alice", {
        published_at: "2026-11-01T08:30:00.123+09:00",
        body_updated_at: "2026-11-02T09:00:00+09:00",
      }),
      body_html: "秘密の本文",
      user: { id: 5, username: "alice", name: "表示名", avatar_small_url: "avatar.png" },
    };
    await crawl(db, fakeZenn(withSitemap({ articles: [item] })));
    const saved = rows(db, "SELECT * FROM articles");
    expect(saved).toEqual([
      {
        id: 1,
        url: urlOf(item),
        title: "記事1",
        article_type: "tech",
        username: "alice",
        user_id: 5,
        publication: null,
        published_at: "2026-10-31T23:30:00Z",
        body_updated_at: "2026-11-02T00:00:00Z",
        liked_count: 1,
        comments_count: 0,
        bookmarked_count: 0,
        body_letters_count: 100,
        fetched_at: "2026-12-31T00:00:00.000Z",
      },
    ]);
  });

  it("凍結された執筆者に、全体の記事を付けない", async () => {
    const db = open();
    const zenn = fakeZenn(
      withSitemap({ articles: articles(150, "alice"), sitemap: { user: [userUrl("ghost")] } }),
    );
    await crawl(db, zenn);
    expect(unit(db, "author", "ghost")).toMatchObject({ status: "unavailable" });
    expect(unit(db, "publication", "ghost")).toMatchObject({ status: "unavailable" });
    expect(articlesOf(db, "ghost")).toEqual([]);
    expect(rows(db, "SELECT id FROM articles")).toHaveLength(150);
    // 絞り込みが無視されたら、続きのページは読まない。
    expect(zenn.requests.filter((url) => url.includes("username=ghost"))).toHaveLength(1);
  });

  it("サイトマップにだけある記事を1件ずつ読み、403と404は見られないものとして記録する", async () => {
    const db = open();
    const listed = article(1, "alice");
    const [single, forbidden, gone] = [2, 3, 4].map((id) => article(id, "bob"));
    const zenn = fakeZenn(
      withSitemap({
        articles: [listed],
        unlisted: [single!],
        forbidden: ["slug-3"],
        sitemap: { article: [listed, single!, forbidden!, gone!].map(urlOf) },
      }),
    );
    await crawl(db, zenn);
    expect(rows(db, "SELECT id FROM articles ORDER BY id")).toEqual([{ id: 1 }, { id: 2 }]);
    expect(rows(db, "SELECT name, status FROM units WHERE kind = 'article' ORDER BY name")).toEqual(
      [
        { name: urlOf(single!), status: "done" },
        { name: urlOf(forbidden!), status: "unavailable" },
        { name: urlOf(gone!), status: "unavailable" },
      ],
    );
    expect(rows(db, "SELECT url FROM sitemap_articles")).toHaveLength(4);
    expect(coveredMonth(db)).toBe("2026-11");
  });

  it("トピックの対応を保存する", async () => {
    const db = open();
    const data = withSitemap({
      articles: [article(1, "alice"), article(2, "alice")],
      topics: { hono: [1, 2], rust: [2] },
    });
    await crawl(db, fakeZenn(data));
    expect(
      rows(db, "SELECT article_id, topic FROM article_topics ORDER BY article_id, topic"),
    ).toEqual([
      { article_id: 1, topic: "hono" },
      { article_id: 2, topic: "hono" },
      { article_id: 2, topic: "rust" },
    ]);
  });

  it("--targetのトピックは、上位に入らなくても小文字で読む", async () => {
    const db = open();
    const data = withSitemap({
      articles: [article(1, "alice"), article(2, "alice")],
      topics: { rust: [1, 2], hono: [1] },
    });
    await crawl(db, fakeZenn(data), { topics: ["Hono"], topicCount: 1 });
    expect(rows(db, "SELECT name FROM units WHERE kind = 'topic' ORDER BY name")).toEqual([
      { name: "hono" },
      { name: "rust" },
    ]);
    expect(rows(db, "SELECT article_id FROM article_topics WHERE topic = 'hono'")).toEqual([
      { article_id: 1 },
    ]);
  });

  it("一覧が上限に達したら、人気順でも読む", async () => {
    const db = open();
    const many = articles(10_001, "alice");
    const zenn = fakeZenn(
      withSitemap({ articles: many, topics: { react: many.map((a) => a.id) } }),
    );
    await crawl(db, zenn);
    expect(zenn.requests).toContain(
      "https://zenn.dev/api/articles?order=alltime&topicname=react&count=100&page=1",
    );
    expect(zenn.requests.filter((url) => url.endsWith("page=101"))).toEqual([]);
  });

  it("サイトマップの形が変わって何も取れなければ、エラーで終わる", async () => {
    const db = open();
    await expect(crawl(db, fakeZenn({}))).rejects.toThrow("サイトマップ");
    expect(coveredMonth(db)).toBeUndefined();
  });

  it("途中で止めて動かし直すと、読み終えた単位を読まずに、止めないときと同じ中身になる", async () => {
    const listed = [
      ...articles(120, "alice"),
      article(200, "bob", { publication: { name: "team" } }),
      article(201, "carol"),
    ];
    const single = article(300, "dave");
    const data = withSitemap({
      articles: listed,
      unlisted: [single],
      forbidden: ["slug-301"],
      topics: { hono: [1, 200], rust: [201] },
      sitemap: {
        article: [listed[0]!, single, article(301, "dave")].map(urlOf),
        user: ["erin", "frank", "ghost"].map(userUrl),
      },
    });

    const once = open();
    await crawl(once, fakeZenn(data));

    const resumed = open();
    const zenn = fakeZenn(data);
    let stops = 0;
    for (;;) {
      const finished = rows(resumed, "SELECT kind, name FROM units WHERE fetched_at IS NOT NULL");
      const sentBefore = zenn.requests.length;
      let failure: unknown;
      await crawl(resumed, zenn, { client: stopAfter(clientOf(zenn), 8) }).catch((error) => {
        failure = error;
      });

      const sent = zenn.requests.slice(sentBefore);
      expect(new Set(sent).size).toBe(sent.length);
      const sentUnits = new Set(sent.map(unitOf));
      expect(finished.map((row) => unitOf.label(row)).filter((key) => sentUnits.has(key))).toEqual(
        [],
      );

      if (!failure) break;
      expect(failure).toMatchObject({ message: "中断" });
      expect(++stops).toBeLessThan(30);
    }

    expect(stops).toBeGreaterThan(1);
    for (const sql of [
      "SELECT * FROM articles ORDER BY id",
      "SELECT * FROM article_topics ORDER BY article_id, topic",
      "SELECT kind, name, status FROM units ORDER BY kind, name",
    ]) {
      expect(rows(resumed, sql)).toEqual(rows(once, sql));
    }
  });

  it("読めない執筆者が1人いても、ほかを読み終え、回は終わらせない", async () => {
    const db = open();
    const data = withSitemap({
      articles: [article(1, "alice"), article(2, "bob")],
      unlisted: [article(3, "carol")],
      sitemap: { article: [article(3, "carol")].map(urlOf) },
      failing: ["https://zenn.dev/api/articles?order=latest&username=bob&count=100&page=1"],
    });
    const error: unknown = await crawl(db, fakeZenn(data)).catch((reason) => reason);
    expect(String(error).match(/author bob/g)).toHaveLength(1);
    expect(unit(db, "author", "alice")).toMatchObject({ status: "done" });
    expect(unit(db, "article", urlOf(article(3, "carol")))).toMatchObject({ status: "done" });
    expect(coveredMonth(db)).toBeUndefined();
  });

  it("終わったあとに足したトピックだけを読む", async () => {
    const db = open();
    const zenn = fakeZenn(withSitemap({ articles: [article(1, "alice")], topics: { rust: [1] } }));
    await crawl(db, zenn, { topicCount: 0 });
    const sentBefore = zenn.requests.length;
    await crawl(db, zenn, { topics: ["rust"], topicCount: 0 });
    expect(zenn.requests.slice(sentBefore)).toEqual([
      "https://zenn.dev/api/articles?order=latest&topicname=rust&count=100&page=1",
    ]);
  });
});

// --------------------------------------------------
// 中断の再現
// --------------------------------------------------

/**
 * limit回の通信のあとは、例外を投げる。
 * クライアントが再試行しないように、クライアントの外で投げる。
 */
function stopAfter(client: Client, limit: number): Client {
  let count = 0;
  const guard = () => {
    if (++count > limit) throw new Error("中断");
  };
  return {
    bytes: async (url, gone) => {
      guard();
      return client.bytes(url, gone);
    },
    json: async <T>(url: string, gone?: readonly number[]) => {
      guard();
      return client.json<T>(url, gone);
    },
  };
}

/** URLを読む単位を、「種類 名前」で返す。 */
function unitOf(url: string): string {
  const { pathname, searchParams } = new URL(url);
  if (pathname.startsWith("/sitemaps/")) return "sitemap ";
  if (pathname === "/api/topics") return "topics ";
  if (pathname !== "/api/articles") return `article ${pathname.split("/").at(-1)}`;
  for (const [key, kind] of [
    ["topicname", "topic"],
    ["username", "author"],
    ["publication_name", "publication"],
  ] as const) {
    const name = searchParams.get(key);
    if (name !== null) return `${kind} ${name}`;
  }
  return "feed ";
}

/** 単位の行を、unitOfと同じ形にする。 */
unitOf.label = ({ kind, name }: Record<string, unknown>) =>
  `${kind} ${kind === "article" ? String(name).split("/").at(-1) : name}`;
