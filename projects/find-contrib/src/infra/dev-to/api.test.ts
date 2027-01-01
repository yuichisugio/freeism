/** @see ./api.ts */
import { describe, expect, it } from "vite-plus/test";

import { createClient } from "../common/client.ts";
import { clientOptions, createDevToApi, type DevToArticle } from "./api.ts";
import { article, fakeDevTo, type FakeDevTo } from "./testing.ts";

const NEWEST = Date.parse("2026-12-10T00:00:00Z");
/** 1日の記事の数。 */
const PER_DAY = 2880;

/**
 * NEWESTからさかのぼって、2分ごとに4件ずつの記事を、daysの日数の分だけ作る。
 * 同じ秒の記事が、読む範囲の境目に来るようにするため。
 */
const manyArticles = (days = 6): DevToArticle[] =>
  Array.from({ length: PER_DAY * days }, (_, index) => {
    const time = new Date(NEWEST - Math.floor(index / 4) * 120_000);
    return article(index, `${time.toISOString().slice(0, 19)}Z`);
  });

/** 偽のdev.toを読むAPIと、受けたURLの記録を返す。 */
function setup(data: FakeDevTo) {
  const { fetch, requests } = fakeDevTo(data);
  const client = createClient({ requestsPerSecond: 1e6, fetch, sleep: async () => {} });
  return { api: createDevToApi(client), requests };
}

const idsOf = (articles: DevToArticle[]) => articles.map(({ id }) => id).toSorted((a, b) => a - b);
const idsOfDay = (articles: DevToArticle[], day: string) =>
  idsOf(articles.filter(({ published_at: publishedAt }) => publishedAt.startsWith(day)));

// --------------------------------------------------
// 1日の記事
// --------------------------------------------------

describe("day", () => {
  it("一覧の途中の日の記事だけを、少ない通信ですべて返す", async () => {
    const articles = manyArticles();
    const { api, requests } = setup({ articles });
    const found = await api.day("2026-12-06");
    expect(found).toHaveLength(PER_DAY);
    expect(idsOf(found)).toEqual(idsOfDay(articles, "2026-12-06"));
    expect(requests.length).toBeLessThan(10);
  });

  it("続けて前の日を読むと、位置を探し直さない", async () => {
    const articles = manyArticles();
    const { api, requests } = setup({ articles });
    await api.day("2026-12-06");
    const before = requests.length;
    const found = await api.day("2026-12-05");
    expect(idsOf(found)).toEqual(idsOfDay(articles, "2026-12-05"));
    expect(requests.length - before).toBeLessThanOrEqual(4);
  });

  it("一覧のいちばん古い日も読む", async () => {
    const articles = manyArticles(3);
    const oldest = articles.at(-1)!.published_at.slice(0, 10);
    const found = await setup({ articles }).api.day(oldest);
    expect(idsOf(found)).toEqual(idsOfDay(articles, oldest));
  });

  it("読む間に新しい記事が増えても、抜けがない", async () => {
    const articles = manyArticles();
    let id = 1_000_000;
    const { api } = setup({
      articles,
      onRequest: () => {
        for (let i = 0; i < 300; i++) articles.push(article(id++, "2026-12-10T00:00:01Z"));
      },
    });
    expect(idsOf(await api.day("2026-12-06"))).toEqual(idsOfDay(articles, "2026-12-06"));
  });

  it("読む間に新しい記事が消えて位置がずれても、抜けがない", async () => {
    const articles = manyArticles();
    const expected = idsOfDay(articles, "2026-12-06");
    const { api } = setup({ articles, onRequest: () => articles.splice(0, 200) });
    expect(idsOf(await api.day("2026-12-06"))).toEqual(expected);
  });

  it.each([
    ["3つに1つ", (size: number) => (size % 3 === 0 ? 3000 : 0)],
    [
      "半分が、ばらばらの古さで",
      (size: number, page: number) => ((size + page) % 2) * ((size * page * 977) % 4000),
    ],
  ])("CDNの古い写しが%s混ざっても、抜けがない", async (_case, staleness) => {
    const articles = manyArticles(8);
    const { api } = setup({ articles, staleness });
    for (const day of ["2026-12-06", "2026-12-05", "2026-12-04"]) {
      expect(idsOf(await api.day(day))).toEqual(idsOfDay(articles, day));
    }
  });
});

// --------------------------------------------------
// タグの記事
// --------------------------------------------------

describe("tagged", () => {
  it("タグの記事を、複数のページに分かれていてもすべて返す", async () => {
    const articles = manyArticles(2).map((source) =>
      source.id % 2 === 0 ? { ...source, tag_list: ["hono"] } : source,
    );
    const { api } = setup({ articles });
    expect(idsOf(await api.tagged("hono"))).toEqual(
      idsOf(articles.filter(({ id }) => id % 2 === 0)),
    );
    expect(await api.tagged("honox")).toEqual([]);
  });
});

// --------------------------------------------------
// キー
// --------------------------------------------------

describe("clientOptions", () => {
  const url = "https://dev.to/api/articles";
  const unauthorized = async () => Response.json({ error: "unauthorized" }, { status: 401 });

  it("キーがあれば、ヘッダーで送る", async () => {
    let headers = new Headers();
    const client = createClient({
      ...clientOptions("test-key"),
      fetch: async (_input, init) => {
        headers = new Headers(init!.headers);
        return Response.json([]);
      },
    });
    await client.json(url);
    expect(headers.get("api-key")).toBe("test-key");
    expect(headers.get("accept")).toBe("application/vnd.forem.api-v1+json");
  });

  it("キーなしで401が返ったら、必要な環境変数を表示して止まる", async () => {
    const client = createClient({ ...clientOptions(undefined), fetch: unauthorized });
    await expect(client.json(url)).rejects.toThrow("DEV_TO_API_KEY");
  });

  it("キーがあるのに401が返ったら、キーが正しくないことを表示して止まる", async () => {
    const client = createClient({ ...clientOptions("test-key"), fetch: unauthorized });
    await expect(client.json(url)).rejects.toThrow("正しくない");
  });
});
