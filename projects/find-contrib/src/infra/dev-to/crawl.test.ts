/** @see ./crawl.ts */
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createClient } from "../common/client.ts";
import { openDatabase } from "../common/database.ts";
import { stopAfter, target } from "../common/testing.ts";
import type { DevToArticle } from "./api.ts";
import { crawlDevTo } from "./crawl.ts";
import { devToSource } from "./source.ts";
import { article, fakeDevTo, type FakeDevTo } from "./testing.ts";

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

// --------------------------------------------------
// 実行と読み取り
// --------------------------------------------------

const month = { all: false, from: "2026-11", to: "2026-11" } as const;
const open = () => openDatabase(":memory:", new URL("./schema.sql", import.meta.url));

/** 2026年10月30日から12月5日まで、10分ごとに1件の記事を作る。 */
const manyArticles = (): DevToArticle[] => {
  const start = Date.parse("2026-10-30T00:00:00Z");
  const count = (Date.parse("2026-12-05T00:00:00Z") - start) / 600_000;
  return Array.from({ length: count }, (_, id) =>
    article(id, `${new Date(start + id * 600_000).toISOString().slice(0, 19)}Z`),
  );
};

/**
 * 偽のdev.toを読み、受けたURLを返す。
 * limitがあれば、その回数の通信のあとで中断する。
 */
async function crawl(
  db: DatabaseSync,
  data: FakeDevTo,
  {
    tags,
    limit = Infinity,
    now = "2026-12-05T00:00:00Z",
    refreshBefore,
  }: {
    tags?: string[];
    limit?: number;
    now?: string;
    refreshBefore?: string;
  } = {},
): Promise<string[]> {
  const { fetch, requests } = fakeDevTo(data);
  const client = createClient({ requestsPerSecond: 1e6, fetch, sleep: async () => {} });
  try {
    await crawlDevTo({
      db,
      client: stopAfter(client, limit),
      scope: tags ? { tags } : month,
      refreshBefore,
      now: () => new Date(now),
    });
  } catch (error) {
    if ((error as Error).message !== "中断") throw error;
  }
  return requests;
}

const idsOf = (db: DatabaseSync) =>
  db
    .prepare("SELECT id FROM articles ORDER BY id")
    .all()
    .map(({ id }) => id as number);

/** タグだけの対象を作る。 */
const tagged = (...devToTags: string[]) => target({ devToTags });

// --------------------------------------------------
// 月のすべての記事
// --------------------------------------------------

describe("月のすべての記事", () => {
  it("月の記事だけを保存し、その月を終わったとみなす", async () => {
    const db = open();
    const articles = manyArticles();
    await crawl(db, { articles });
    expect(idsOf(db)).toEqual(
      articles
        .filter(({ published_at: publishedAt }) => publishedAt.startsWith("2026-11"))
        .map(({ id }) => id),
    );
    expect(devToSource.coverage(db).missing("2026-10", "2026-12")).toEqual(["2026-10", "2026-12"]);
  });

  it("途中で止めて動かし直すと、終わった日を読まずに、残りを読む", async () => {
    const db = open();
    const data = { articles: manyArticles() };
    await crawl(db, data, { limit: 4 });
    const saved = idsOf(db).length;
    expect(saved).toBeGreaterThan(0);
    expect(devToSource.coverage(db).missing("2026-11", "2026-11")).toEqual(["2026-11"]);

    await crawl(db, data);
    expect(idsOf(db)).toHaveLength(30 * 144);
    expect(devToSource.coverage(db).missing("2026-11", "2026-11")).toEqual([]);
    expect(await crawl(db, data)).toEqual([]);
  });

  it("読み直しでは、月の記事をもう一度読んで、数を新しくする", async () => {
    const db = open();
    const articles = (reactions: number) =>
      manyArticles().map((one) => ({ ...one, public_reactions_count: reactions }));
    await crawl(db, { articles: articles(1) });
    const options = { now: "2026-12-05T12:00:00Z", refreshBefore: "2026-12-05T06:00:00.000Z" };
    await crawl(db, { articles: articles(5) }, options);
    expect(db.prepare("SELECT * FROM articles").get()).toMatchObject({ liked_count: 5 });
    expect(await crawl(db, { articles: articles(9) }, options)).toEqual([]);
  });

  it("使う項目だけを保存し、説明と表示名を残さない", async () => {
    const db = open();
    const articles = [
      article(1, "2026-11-03T01:23:45Z", {
        title: "Honoで作る",
        public_reactions_count: 9,
        tag_list: ["hono", "webdev"],
        user: { username: "alice", github_username: "alice-gh" },
      }),
      article(2, "2026-12-04T00:00:00Z", { tag_list: ["hono"] }),
    ];
    await crawl(db, { articles }, { tags: ["hono"] });
    expect(db.prepare("SELECT * FROM articles WHERE id = 1").get()).toEqual({
      id: 1,
      url: "https://dev.to/alice/article-1",
      title: "Honoで作る",
      username: "alice",
      published_at: "2026-11-03T01:23:45Z",
      liked_count: 9,
      fetched_at: "2026-12-05T00:00:00.000Z",
    });
    const topics = db.prepare("SELECT topic FROM article_topics WHERE article_id = 1").all();
    expect(topics).toEqual([{ topic: "hono" }, { topic: "webdev" }]);
    expect(db.prepare("SELECT * FROM authors WHERE username = 'alice'").get()).toEqual({
      username: "alice",
      github_username: "alice-gh",
    });
    const dump = ["articles", "article_topics", "authors", "units"].map((table) =>
      db.prepare(`SELECT * FROM ${table}`).all(),
    );
    expect(JSON.stringify(dump)).not.toContain("捨てる");
  });
});

// --------------------------------------------------
// タグの記事
// --------------------------------------------------

describe("タグの記事", () => {
  const articles = [
    article(1, "2023-02-24T00:00:00Z", { tag_list: ["hono"] }),
    article(2, "2026-11-03T00:00:00Z", { tag_list: ["hono"] }),
    article(3, "2026-11-03T00:00:00Z", { tag_list: ["react"] }),
  ];

  it("タグの全期間の記事だけを読み、月のすべてを読んだことにはしない", async () => {
    const db = open();
    const requests = await crawl(db, { articles }, { tags: ["hono"] });
    expect(idsOf(db)).toEqual([1, 2]);
    expect(requests).toHaveLength(1);

    const coverage = devToSource.coverage(db, tagged("Hono"));
    expect(coverage.all).toEqual({ from: "", to: "2026-11" });
    expect(coverage.missing("2023-02", "2026-11")).toEqual([]);
    expect(devToSource.coverage(db).missing("2026-11", "2026-11")).toEqual(["2026-11"]);
    expect(devToSource.coverage(db, tagged("react")).all).toBeUndefined();
  });

  it("月のすべてを読んでいれば、タグを読んでいなくても、その月を足りるとみなす", async () => {
    const db = open();
    await crawl(db, { articles: manyArticles() });
    expect(devToSource.coverage(db, tagged("hono")).missing("2026-10", "2026-11")).toEqual([
      "2026-10",
    ]);
  });

  it("先月に読んだタグは読み直し、今月に読んだものは読まない", async () => {
    const db = open();
    const tags = ["hono"];
    await crawl(db, { articles }, { tags });
    expect(await crawl(db, { articles }, { tags })).toEqual([]);
    const next = await crawl(db, { articles }, { tags, now: "2027-01-01T00:00:00Z" });
    expect(next).toHaveLength(1);
    const refreshBefore = "2027-01-02T00:00:00.000Z";
    const refreshed = { tags, now: "2027-01-03T00:00:00Z", refreshBefore };
    expect(await crawl(db, { articles }, refreshed)).toHaveLength(1);
    expect(await crawl(db, { articles }, refreshed)).toEqual([]);
  });

  it("使えない文字を含むタグは、記事のないタグとして読み終える", async () => {
    const db = open();
    const tags = ["next.js", "hono"];
    await crawl(db, { articles, invalid: ["next.js"] }, { tags });
    expect(idsOf(db)).toEqual([1, 2]);
    expect(await crawl(db, { articles, invalid: ["next.js"] }, { tags })).toEqual([]);
  });

  it("読めないタグがあっても、ほかを読み終えてから、名前を表示して終わる", async () => {
    const db = open();
    const crawling = crawl(db, { articles, failing: ["react"] }, { tags: ["react", "hono"] });
    await expect(crawling).rejects.toThrow("tag react");
    expect(idsOf(db)).toEqual([1, 2]);
  });
});

// --------------------------------------------------
// 取得のコマンドの案内
// --------------------------------------------------

describe("devToSource.fetchCommand", () => {
  it("タグがあれば、--targetを付けたコマンドを返す", () => {
    const command = "node src/infra/dev-to/fetch.ts --month 2026-11";
    expect(devToSource.fetchCommand(month, tagged("hono"))).toBe(
      `${command} --target {対象のファイル}`,
    );
    expect(devToSource.fetchCommand(month, tagged())).toBe(command);
    expect(devToSource.fetchCommand(month)).toBe(command);
  });

  it("タグのない全期間は、最初の月から指定する", () => {
    expect(devToSource.fetchCommand({ all: true })).toBe(
      "node src/infra/dev-to/fetch.ts --from 2015-01 --to {最後の月}",
    );
  });
});
