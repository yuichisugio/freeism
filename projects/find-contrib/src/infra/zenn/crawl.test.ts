/** @see ./crawl.ts */
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createClient } from "../common/client.ts";
import { openDatabase } from "../common/database.ts";
import { stopAfter } from "../common/testing.ts";
import { roundCoverage } from "../common/units.ts";
import type { ZennArticle, ZennBook, ZennScrap } from "./api.ts";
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

/** 本を1件作る。 */
function book(id: number, username: string, extra: Partial<ZennBook> = {}): ZennBook {
  return {
    id,
    path: `/${username}/books/book-${id}`,
    title: `本${id}`,
    price: 500,
    bestseller: false,
    published_at: "2026-11-01T09:00:00.000+09:00",
    body_updated_at: "2026-11-02T09:00:00.000+09:00",
    liked_count: id,
    user: { username },
    ...extra,
  };
}

/** スクラップを1件作る。 */
function scrap(id: number, username: string, extra: Partial<ZennScrap> = {}): ZennScrap {
  return {
    id,
    path: `/${username}/scraps/scrap-${id}`,
    title: `スクラップ${id}`,
    publication: null,
    topics: [],
    created_at: "2026-11-01T09:00:00.000+09:00",
    last_comment_created_at: null,
    closed: false,
    closed_at: null,
    archived: false,
    can_others_post: false,
    comments_count: 0,
    liked_count: id,
    user: { username },
    ...extra,
  };
}

const urlOf = (item: { path: string }) => `https://zenn.dev${item.path}`;
const userUrl = (name: string) => `https://zenn.dev/${name}`;
const publicationUrl = (name: string) => `https://zenn.dev/p/${name}`;
const articles = (count: number, username: string, firstId = 1) =>
  Array.from({ length: count }, (_, index) => article(firstId + index, username));

/** サイトマップには、記事、Publication、本が少なくとも1つずつ要る。 */
function withSitemap(data: FakeZenn): FakeZenn {
  return {
    ...data,
    sitemap: {
      article: (data.articles ?? []).slice(0, 1).map(urlOf),
      publication: [publicationUrl("team")],
      book: [`${userUrl("writer")}/books/intro`],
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
  {
    topics = [] as string[],
    topicCount = 1500,
    client = clientOf(zenn),
    now = "2026-12-31T00:00:00Z",
    months = undefined as { from: string; to: string } | undefined,
    refreshBefore = undefined as string | undefined,
  } = {},
) {
  await crawlZenn({
    db,
    client,
    topics,
    topicCount,
    months,
    refreshBefore,
    now: () => new Date(now),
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
    expect(roundCoverage(db).all?.to).toBe("2026-11");
  });

  it("取得が終わったら、記事の件数と、種類ごとの見られなかった単位の件数を表示する", async () => {
    const data = withSitemap({
      articles: [article(1, "alice"), article(2, "bob")],
      forbidden: ["slug-3", "slug-4"],
      sitemap: { article: [article(3, "carol"), article(4, "carol")].map(urlOf) },
      users: { alice: "alice-gh" },
      frozen: ["bob"],
    });
    await crawl(open(), fakeZenn(data));
    // carolは記事の一覧がないため、authorとpublicationが見られないものになる。
    // teamも、記事のないpublicationになる。
    expect(console.log).toHaveBeenLastCalledWith(
      "Zennの取得が終わりました。記事: 2件\n見られなかった単位: article 2件、author 1件、profile 1件、publication 2件",
    );
  });

  it("見られなかった単位がなければ、記事の件数だけを表示する", async () => {
    const data = withSitemap({
      articles: [article(1, "alice", { publication: { name: "team" } })],
      users: { alice: null },
      books: [book(1, "writer")],
    });
    await crawl(open(), fakeZenn(data));
    expect(console.log).toHaveBeenLastCalledWith("Zennの取得が終わりました。記事: 1件");
  });

  it("回が終わったあとでも、未読に戻した単位だけを読み直す", async () => {
    const db = open();
    const [listed, single] = [article(1, "alice"), article(2, "alice")];
    const data = withSitemap({
      articles: [listed!],
      unlisted: [single!],
      users: { alice: "alice-gh" },
      sitemap: { article: [listed!, single!].map(urlOf) },
    });
    await crawl(db, fakeZenn({ ...data, forbidden: ["slug-2"], frozen: ["alice"] }));
    expect(roundCoverage(db).all?.to).toBe("2026-11");

    // src/infra/document.mdに書いた戻し方と同じSQL。
    db.exec(
      "UPDATE units SET status = NULL, fetched_at = NULL WHERE status = 'unavailable' AND kind IN ('article', 'profile')",
    );
    const zenn = fakeZenn(data);
    await crawl(db, zenn);

    expect(zenn.requests).toEqual([
      "https://zenn.dev/api/articles/slug-2",
      "https://zenn.dev/api/users/alice",
    ]);
    expect(rows(db, "SELECT id FROM articles ORDER BY id")).toEqual([{ id: 1 }, { id: 2 }]);
    expect(rows(db, "SELECT github_username FROM authors")).toEqual([
      { github_username: "alice-gh" },
    ]);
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

  it("トピックは、指定の件数になるまで次のページも読む", async () => {
    const db = open();
    const topics = Object.fromEntries(
      Array.from({ length: 250 }, (_, index) => [`topic${index}`, [1]]),
    );
    await crawl(db, fakeZenn(withSitemap({ articles: [article(1, "alice")], topics })), {
      topicCount: 150,
    });
    expect(rows(db, "SELECT name FROM units WHERE kind = 'topic'")).toHaveLength(150);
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
    expect(roundCoverage(db).all?.to).toBeUndefined();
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
      users: { alice: "alice-gh", bob: null },
      books: Array.from({ length: 101 }, (_, index) => book(index + 1, "alice")),
      unlistedBooks: [book(900, "alice")],
      scraps: [scrap(1, "bob"), scrap(2, "carol")],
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
      expect(++stops).toBeLessThan(50);
    }

    expect(stops).toBeGreaterThan(1);
    for (const sql of [
      "SELECT * FROM articles ORDER BY id",
      "SELECT * FROM article_topics ORDER BY article_id, topic",
      "SELECT * FROM authors ORDER BY username",
      "SELECT * FROM books ORDER BY id",
      "SELECT * FROM scraps ORDER BY id",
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
    expect(roundCoverage(db).all?.to).toBeUndefined();
  });

  it("読めなかった執筆者を、あとの手順で読めれば、回を終える", async () => {
    const db = open();
    const zenn = fakeZenn(withSitemap({ articles: [article(1, "alice"), article(2, "bob")] }));
    let failures = 0;
    const fetch: typeof globalThis.fetch = async (input, init) => {
      // 1回目に読むときは、取り直しても失敗し続ける。
      const isFailing = String(input).includes("username=bob&") && ++failures <= 5;
      return isFailing ? new Response(null, { status: 500 }) : zenn.fetch(input, init);
    };
    await crawl(db, { fetch });
    expect(failures).toBeGreaterThan(5);
    expect(unit(db, "author", "bob")).toMatchObject({ status: "done" });
    expect(roundCoverage(db).all?.to).toBe("2026-11");
  });

  it("記事のある執筆者のGitHub名を保存し、書いていなければnullにする", async () => {
    const db = open();
    const names = ["alice", "bob", "carol", "frozen", "gone"];
    const zenn = fakeZenn(
      withSitemap({
        articles: names.map((name, index) => article(index + 1, name)),
        users: { alice: "alice-gh", bob: null, carol: "", ghost: "ghost-gh" },
        frozen: ["frozen"],
        sitemap: { user: [userUrl("ghost")] },
      }),
    );
    await crawl(db, zenn);
    expect(rows(db, "SELECT * FROM authors ORDER BY username")).toEqual([
      { username: "alice", github_username: "alice-gh" },
      { username: "bob", github_username: null },
      { username: "carol", github_username: null },
    ]);
    expect(unit(db, "profile", "frozen")).toMatchObject({ status: "unavailable" });
    expect(unit(db, "profile", "gone")).toMatchObject({ status: "unavailable" });
    expect(unit(db, "profile", "ghost")).toBeUndefined();
  });

  it("本とスクラップを最後のページまで読み、一覧に出ないものを執筆者ごとの一覧で補う", async () => {
    const db = open();
    const books = Array.from({ length: 201 }, (_, index) => book(index + 1, "alice"));
    const scraps = Array.from({ length: 101 }, (_, index) => scrap(index + 1, "bob"));
    const zenn = fakeZenn(
      withSitemap({
        articles: [article(1, "carol")],
        books,
        // writerはサイトマップの本だけで分かる執筆者。
        unlistedBooks: [book(900, "alice"), book(901, "writer")],
        scraps,
        unlistedScraps: [scrap(900, "bob")],
      }),
    );
    await crawl(db, zenn);
    expect(rows(db, "SELECT id FROM books")).toHaveLength(203);
    expect(rows(db, "SELECT id FROM books WHERE id >= 900")).toEqual([{ id: 900 }, { id: 901 }]);
    expect(rows(db, "SELECT id FROM scraps")).toHaveLength(102);
    expect(rows(db, "SELECT kind, name FROM units WHERE fetched_at IS NULL")).toEqual([]);
  });

  it("本とスクラップは、決めた列だけを、UTCの日時で保存する", async () => {
    const db = open();
    const item = scrap(2, "bob", {
      publication: { name: "team" },
      topics: [{ name: "hono" }, { name: "rust" }],
      last_comment_created_at: "2026-11-03T09:00:00+09:00",
      closed: true,
      closed_at: "2026-11-04T09:00:00+09:00",
      can_others_post: true,
      comments_count: 3,
    });
    const zenn = fakeZenn(
      withSitemap({
        articles: [article(1, "carol")],
        books: [book(1, "alice", { bestseller: true })],
        scraps: [item, scrap(3, "bob", { user: null })],
      }),
    );
    await crawl(db, zenn);
    expect(rows(db, "SELECT * FROM books")).toEqual([
      {
        id: 1,
        url: "https://zenn.dev/alice/books/book-1",
        title: "本1",
        username: "alice",
        price: 500,
        bestseller: 1,
        published_at: "2026-11-01T00:00:00Z",
        body_updated_at: "2026-11-02T00:00:00Z",
        liked_count: 1,
      },
    ]);
    expect(rows(db, "SELECT * FROM scraps ORDER BY id")).toEqual([
      {
        id: 2,
        url: "https://zenn.dev/bob/scraps/scrap-2",
        title: "スクラップ2",
        username: "bob",
        publication: "team",
        topics: "hono rust",
        created_at: "2026-11-01T00:00:00Z",
        last_comment_created_at: "2026-11-03T00:00:00Z",
        closed: 1,
        closed_at: "2026-11-04T00:00:00Z",
        archived: 0,
        can_others_post: 1,
        comments_count: 3,
        liked_count: 2,
      },
      expect.objectContaining({ id: 3, username: null, publication: null, topics: "" }),
    ]);
  });

  it("絞り込みが無視された執筆者の本とスクラップは、読むのをやめて捨てる", async () => {
    const db = open();
    const zenn = fakeZenn(
      withSitemap({
        articles: [article(1, "carol")],
        books: Array.from({ length: 101 }, (_, index) => book(index + 1, "alice")),
      }),
    );
    await crawl(db, zenn);
    expect(unit(db, "book_author", "writer")).toMatchObject({ status: "unavailable" });
    expect(zenn.requests.filter((url) => url.includes("username=writer"))).toHaveLength(1);
  });

  it("すべて終わると、先月までを足りるとみなす", async () => {
    const db = open();
    const data = withSitemap({
      articles: [article(1, "alice")],
      books: [book(1, "alice")],
      scraps: [scrap(1, "alice")],
    });
    await crawl(db, fakeZenn(data));
    expect(roundCoverage(db).all?.to).toBe("2026-11");
  });

  it("本の一覧が読めなければ、回は終わらせない", async () => {
    const db = open();
    const data = withSitemap({
      articles: [article(1, "alice")],
      failing: ["https://zenn.dev/api/books?order=latest&count=100&page=1"],
    });
    await expect(crawl(db, fakeZenn(data))).rejects.toThrow("book_page 1");
    expect(roundCoverage(db).all?.to).toBeUndefined();
  });

  it("本とスクラップの応答の形が変わったら、エラーで終わる", async () => {
    const db = open();
    const zenn = fakeZenn(withSitemap({ articles: [article(1, "alice")] }));
    const renamed: typeof fetch = async (input) =>
      String(input).includes("/api/scraps")
        ? new Response(JSON.stringify({ items: [], next_page: null }))
        : zenn.fetch(input);
    await expect(crawl(db, { fetch: renamed })).rejects.toThrow(TypeError);
    expect(roundCoverage(db).all?.to).toBeUndefined();
  });

  it("サイトマップから本の執筆者を読めなければ、エラーで終わる", async () => {
    const db = open();
    const data = withSitemap({ articles: [article(1, "alice")], sitemap: { book: [] } });
    await expect(crawl(db, fakeZenn(data))).rejects.toThrow("サイトマップ");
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

/** URLを読む単位を、「種類 名前」で返す。 */
function unitOf(url: string): string {
  const { pathname, searchParams } = new URL(url);
  if (pathname.startsWith("/sitemaps/")) return "sitemap ";
  if (pathname === "/api/topics") return "topics ";
  if (pathname.startsWith("/api/users/")) return `profile ${pathname.split("/").at(-1)}`;
  for (const [path, kind] of [
    ["/api/books", "book"],
    ["/api/scraps", "scrap"],
  ] as const) {
    if (pathname !== path) continue;
    const username = searchParams.get("username");
    return username === null
      ? `${kind}_page ${searchParams.get("page")}`
      : `${kind}_author ${username}`;
  }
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

describe("数の読み直し", () => {
  const october = "2026-10-15T00:00:00Z";
  const liked = (likes: number) => [
    article(1, "alice", { liked_count: likes }),
    article(2, "alice", { liked_count: likes, published_at: october }),
    article(3, "bob", { liked_count: likes, published_at: october }),
  ];
  const likesOf = (db: DatabaseSync) =>
    rows(db, "SELECT liked_count FROM articles ORDER BY id").map((row) => row.liked_count);
  const november = {
    months: { from: "2026-11", to: "2026-11" },
    now: "2027-01-05T00:00:00Z",
    refreshBefore: "2027-01-04T00:00:00.000Z",
  };

  it("月を指定すると、その月に書いた執筆者の記事だけを読み、回には数えない", async () => {
    const db = open();
    await crawl(db, fakeZenn(withSitemap({ articles: liked(1) })));
    const coverage = roundCoverage(db).all;

    const zenn = fakeZenn(withSitemap({ articles: liked(5) }));
    await crawl(db, zenn, november);
    expect(zenn.requests).toHaveLength(1);
    expect(zenn.requests[0]).toContain("username=alice");
    expect(likesOf(db)).toEqual([5, 5, 1]);
    expect(roundCoverage(db).all).toEqual(coverage);

    const again = fakeZenn(withSitemap({ articles: liked(9) }));
    await crawl(db, again, november);
    expect(again.requests).toEqual([]);
  });

  it("その月の記事がデータベースになければ、エラーで止まる", async () => {
    await expect(crawl(open(), fakeZenn({}), november)).rejects.toThrow("--all");
  });

  it("全体では、同じ月でも新しい回を始めて、すべてを読み直す", async () => {
    const db = open();
    const now = "2026-12-20T00:00:00Z";
    await crawl(db, fakeZenn(withSitemap({ articles: liked(1) })), { now });
    const options = { refreshBefore: "2026-12-30T00:00:00.000Z" };
    await crawl(db, fakeZenn(withSitemap({ articles: liked(5) })), options);
    expect(likesOf(db)).toEqual([5, 5, 5]);
  });
});
