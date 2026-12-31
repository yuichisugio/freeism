/**
 * テスト用の偽のdev.to。
 * 本物で確かめた動きに合わせて答える。
 *
 * @see ./api.test.ts
 * @see ./crawl.test.ts
 */
import type { DevToArticle } from "./api.ts";

export type FakeDevTo = {
  /** 公開中の記事。通信の間に変えると、一覧も変わる。 */
  articles: DevToArticle[];
  /** 通信のたびに、何回目かを受けて、記事を変える。 */
  onRequest?: (count: number) => void;
  /** URLの1ページの件数とページから、写しにまだない新しい記事の数を返す。 */
  staleness?: (size: number, page: number) => number;
  /** 500を返すタグ。 */
  failing?: string[];
  /** 使えない文字を含むため、404を返すタグ。 */
  invalid?: string[];
};

/** 記事を1件作る。 */
export function article(
  id: number,
  publishedAt: string,
  changes: Partial<DevToArticle> = {},
): DevToArticle {
  const user = { username: "bob", github_username: null, ...changes.user };
  return {
    id,
    title: `記事${id}`,
    published_at: publishedAt,
    public_reactions_count: 0,
    tag_list: [],
    ...changes,
    url: `https://dev.to/${user.username}/article-${id}`,
    user,
  };
}

/** 本物の応答にある、保存しない項目を足す。 */
const withPrivateFields = (source: DevToArticle) => ({
  ...source,
  description: "捨てる説明",
  user: { ...source.user, name: "捨てる表示名", twitter_username: "捨てる連絡先" },
});

/** 偽のfetchと、受けたURLの記録を返す。 */
export function fakeDevTo(data: FakeDevTo): { fetch: typeof fetch; requests: string[] } {
  const requests: string[] = [];
  /** CDNに残った応答。 */
  const copies = new Map<string, DevToArticle[]>();

  const list = (params: URLSearchParams, pathname: string) => {
    const size = Number(params.get("per_page"));
    const page = Number(params.get("page"));
    const tag = params.get("tag");
    // 新しい順の一覧では、同じ秒の記事の順番が、応答ごとに変わる。
    const tie = requests.length % 2 === 0 ? 1 : -1;
    const listed =
      pathname === "/api/articles/latest"
        ? data.articles
            .toSorted((a, b) => b.published_at.localeCompare(a.published_at) || (a.id - b.id) * tie)
            .slice(data.staleness?.(size, page) ?? 0)
        : data.articles.filter(({ tag_list: tags }) => tags.includes(tag!));
    return listed.slice((page - 1) * size, page * size);
  };

  const send = async (input: string | URL | Request): Promise<Response> => {
    const url = String(input);
    requests.push(url);
    data.onRequest?.(requests.length);
    const { pathname, searchParams } = new URL(url);
    if (data.failing?.includes(searchParams.get("tag")!))
      return new Response(null, { status: 500 });
    if (data.invalid?.includes(searchParams.get("tag")!))
      return new Response(null, { status: 404 });
    if (!copies.has(url)) copies.set(url, list(searchParams, pathname));
    return Response.json(copies.get(url)!.map(withPrivateFields));
  };
  return { fetch: send as typeof fetch, requests };
}
