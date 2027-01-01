/**
 * テスト用の偽のZenn。
 * 本物で確かめた動きに合わせて答える。
 *
 * @see ./crawl.test.ts
 */
import { gzipSync } from "node:zlib";

import type { ZennArticle, ZennBook, ZennFeedItem, ZennScrap } from "./api.ts";

export type FakeZenn = {
  /** 一覧と1件の取得に出る記事。 */
  articles?: ZennArticle[];
  /** 一覧に出ず、1件の取得でだけ読める記事。 */
  unlisted?: ZennArticle[];
  /** トピック名（小文字）ごとの記事のID。 */
  topics?: Record<string, number[]>;
  /** サイトマップの種類ごとのURL。 */
  sitemap?: { article?: string[]; publication?: string[]; user?: string[]; book?: string[] };
  /** 1件の取得で403を返す記事のslug。 */
  forbidden?: string[];
  /** 500を返すURL。 */
  failing?: string[];
  /** ユーザー名ごとのGitHub名。 */
  users?: Record<string, string | null>;
  /** プロフィールの取得で403を返すユーザー名。 */
  frozen?: string[];
  /** 全体と執筆者ごとの一覧に出る本とスクラップ。 */
  books?: ZennBook[];
  scraps?: ZennScrap[];
  /** 執筆者ごとの一覧にだけ出る本とスクラップ。 */
  unlistedBooks?: ZennBook[];
  unlistedScraps?: ZennScrap[];
};

const ORIGIN = "https://zenn.dev";
const PAGE_SIZE = 100;
const MAX_PAGE = 100;
/** scrapは、読まないサイトマップがあることを表す。 */
const SITEMAP_KINDS = ["article", "publication", "user", "book", "scrap"] as const;

const slugOf = (article: ZennArticle) => article.path.split("/").at(-1);
const status = (code: number) => new Response(null, { status: code });
const json = (body: unknown) => new Response(JSON.stringify(body));

/** 偽のfetchと、受けたURLの記録を返す。 */
export function fakeZenn(data: FakeZenn): { fetch: typeof fetch; requests: string[] } {
  const listed = data.articles ?? [];
  const latest = listed.toSorted((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at));
  const alltime = listed.toSorted((a, b) => b.liked_count - a.liked_count);
  const topics = data.topics ?? {};
  const requests: string[] = [];

  /** サイトマップの一覧か、1つの種類のサイトマップを返す。 */
  function sitemap(file: string): Response {
    if (file === "_index.xml") {
      const locs = SITEMAP_KINDS.map((kind) => `<loc>${ORIGIN}/sitemaps/${kind}1.xml.gz</loc>`);
      return new Response(`<sitemapindex>${locs.join("")}</sitemapindex>`);
    }
    const kind = file.replace("1.xml.gz", "") as keyof NonNullable<FakeZenn["sitemap"]>;
    // 本物と同じように、言語違いのURLも並べる。
    const locs = (data.sitemap?.[kind] ?? []).flatMap((url) => [url, `${url}?locale=en`]);
    const xml = `<urlset>${locs.map((url) => `<url><loc>${url}</loc></url>`).join("")}</urlset>`;
    return new Response(new Uint8Array(gzipSync(xml)));
  }

  /**
   * 記事の一覧の1ページを返す。
   * 存在しない執筆者とPublicationの絞り込みは無視する。
   */
  function articleList(query: URLSearchParams): Response {
    const page = Number(query.get("page"));
    if (page > MAX_PAGE) return status(404);

    let rows = query.get("order") === "alltime" ? alltime : latest;
    const topic = query.get("topicname");
    if (topic !== null) {
      const ids = new Set(topics[topic]);
      rows = rows.filter((article) => ids.has(article.id));
    }
    const username = query.get("username");
    const publication = query.get("publication_name");
    if (username !== null || publication !== null) {
      const matched = rows.filter((article) =>
        username !== null
          ? article.user.username === username
          : article.publication?.name === publication,
      );
      if (matched.length > 0) rows = matched;
    }

    const end = page * PAGE_SIZE;
    return json({
      articles: rows.slice(end - PAGE_SIZE, end),
      next_page: end < rows.length ? page + 1 : null,
    });
  }

  /**
   * 本かスクラップの一覧の1ページを返す。
   * 存在しない執筆者の絞り込みは無視する。
   */
  function feedList(kind: "books" | "scraps", query: URLSearchParams): Response {
    let rows: ZennFeedItem[] = data[kind] ?? [];
    const username = query.get("username");
    if (username !== null) {
      const unlisted = (kind === "books" ? data.unlistedBooks : data.unlistedScraps) ?? [];
      const matched = [...rows, ...unlisted].filter((item) => item.user?.username === username);
      if (matched.length > 0) rows = matched;
    }
    const page = Number(query.get("page"));
    const end = page * PAGE_SIZE;
    return json({
      [kind]: rows.slice(end - PAGE_SIZE, end),
      next_page: end < rows.length ? page + 1 : null,
    });
  }

  /**
   * ユーザーのプロフィールを返す。
   * 凍結されたユーザーには403を返す。
   */
  function userDetail(username: string): Response {
    if (data.frozen?.includes(username)) return status(403);
    const github = data.users?.[username];
    if (github === undefined) return status(404);
    return json({ user: { username, name: "表示名", bio: "自己紹介", github_username: github } });
  }

  /** 記事の多い順のトピックを1ページ返す。 */
  function topicList(query: URLSearchParams): Response {
    const names = Object.keys(topics).toSorted((a, b) => topics[b]!.length - topics[a]!.length);
    const end = Number(query.get("page")) * PAGE_SIZE;
    return json({ topics: names.slice(end - PAGE_SIZE, end).map((name) => ({ name })) });
  }

  /** 記事1件を返す。 */
  function articleDetail(slug: string): Response {
    if (data.forbidden?.includes(slug)) return status(403);
    const article = [...listed, ...(data.unlisted ?? [])].find((item) => slugOf(item) === slug);
    return article ? json({ article }) : status(404);
  }

  /** URLに応じた応答を返す。 */
  function respond(url: string): Response {
    if (data.failing?.includes(url)) return status(500);
    const { pathname, searchParams } = new URL(url);
    if (pathname.startsWith("/sitemaps/")) return sitemap(pathname.slice("/sitemaps/".length));
    if (pathname === "/api/topics") return topicList(searchParams);
    if (pathname === "/api/articles") return articleList(searchParams);
    if (pathname.startsWith("/api/articles/")) {
      return articleDetail(pathname.slice("/api/articles/".length));
    }
    if (pathname === "/api/books") return feedList("books", searchParams);
    if (pathname === "/api/scraps") return feedList("scraps", searchParams);
    if (pathname.startsWith("/api/users/")) return userDetail(pathname.slice("/api/users/".length));
    return status(404);
  }

  return {
    requests,
    fetch: async (input) => {
      const url = String(input);
      requests.push(url);
      return respond(url);
    },
  };
}
