/**
 * テスト用の偽のQiita。
 * 本物で確かめた動きに合わせて答える。
 *
 * @see ./crawl.test.ts
 */
import type { QiitaItem } from "./api.ts";

export type FakeQiita = {
  items?: QiitaItem[];
  /** 検索に出ず、サイトマップと1件の取得でだけ見つかる記事。 */
  unlisted?: QiitaItem[];
  /** サイトマップにだけ残る、削除された記事のID。 */
  deleted?: string[];
  /** 500を返す日（日本時間）。 */
  failing?: string[];
};

const PAGE_SIZE = 100;
const SITEMAP = "https://cdn.qiita.com/sitemap-https";

/** 日本時間の日付を返す。 */
const japaneseDate = (time: string) =>
  new Date(Date.parse(time) + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);

/**
 * 記事を1件作る。
 * idは、20桁にそろえる。
 */
export function item(id: string, createdAt: string, changes: Partial<QiitaItem> = {}): QiitaItem {
  const user = { id: "bob", permanent_id: 1, github_login_name: null, ...changes.user };
  return {
    id: id.padStart(20, "0"),
    title: `記事${id}`,
    created_at: createdAt,
    updated_at: createdAt,
    likes_count: 0,
    stocks_count: 0,
    comments_count: 0,
    slide: false,
    organization_url_name: null,
    tags: [],
    ...changes,
    url: `https://qiita.com/${user.id}/items/${id.padStart(20, "0")}`,
    user,
  };
}

/** 本物の応答にある、保存しない項目を足す。 */
const withPrivateFields = (source: QiitaItem) => ({
  ...source,
  body: "捨てる本文",
  rendered_body: "<p>捨てる本文</p>",
  user: { ...source.user, name: "捨てる表示名", description: "捨てる自己紹介" },
});

/** 偽のfetchと、受けたURLの記録を返す。 */
export function fakeQiita(data: FakeQiita): { fetch: typeof fetch; requests: string[] } {
  const listed = (data.items ?? []).toSorted(
    (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
  );
  const all = [...listed, ...(data.unlisted ?? [])];
  const requests: string[] = [];

  /** 日付の条件に合う記事の、1ページ分を返す。 */
  function search(params: URLSearchParams): Response {
    const query = params.get("query")!;
    const since = /created:>=(\S+)/.exec(query)?.[1] ?? "";
    const until = /created:<(\d\S+)/.exec(query)![1]!;
    if (data.failing?.includes(since)) return new Response(null, { status: 500 });
    const found = listed.filter(({ created_at: createdAt }) => {
      const date = japaneseDate(createdAt);
      return since <= date && date < until;
    });
    const start = (Number(params.get("page")) - 1) * PAGE_SIZE;
    return Response.json(found.slice(start, start + PAGE_SIZE).map(withPrivateFields), {
      headers: { "Total-Count": String(found.length) },
    });
  }

  const send = async (input: string | URL | Request): Promise<Response> => {
    const url = String(input);
    requests.push(url);
    const { pathname, searchParams } = new URL(url);
    if (url === `${SITEMAP}/sitemap.xml.gz`) {
      const locs = [1, 2].map((n) => `<sitemap><loc>${SITEMAP}/sitemap${n}.xml.gz</loc></sitemap>`);
      return new Response(`<sitemapindex>${locs.join("")}</sitemapindex>`);
    }
    if (url === `${SITEMAP}/sitemap1.xml.gz`) {
      return new Response("<urlset><url><loc>https://qiita.com/tags/hono</loc></url></urlset>");
    }
    if (url === `${SITEMAP}/sitemap2.xml.gz`) {
      const urls = [
        ...all.map((article) => article.url),
        ...(data.deleted ?? []).map((id) => `https://qiita.com/gone/items/${id}`),
      ];
      return new Response(
        `<urlset>${urls.map((loc) => `<url><loc>${loc}</loc></url>`).join("")}</urlset>`,
      );
    }
    if (pathname === "/api/v2/items") return search(searchParams);
    const found = all.find(({ id }) => pathname === `/api/v2/items/${id}`);
    return found ? Response.json(withPrivateFields(found)) : new Response(null, { status: 404 });
  };
  return { fetch: send as typeof fetch, requests };
}
