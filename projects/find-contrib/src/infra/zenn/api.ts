/**
 * Zennの応答の型と、1つの条件を最後まで読む処理。
 * 公式に案内されていないAPIとサイトマップを読む。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「Zenn」
 * @see ./crawl.test.ts
 */
import { gunzipSync } from "node:zlib";

import type { Client } from "../common/client.ts";
import { CommandError } from "../common/command.ts";

export const ORIGIN = "https://zenn.dev";
/** 1ページの件数の上限。 */
const PAGE_SIZE = 100;
/** 記事の一覧で読めるページ数の上限。 */
const MAX_PAGE = 100;
/** 1つの条件で読める記事の上限。 */
export const MAX_ARTICLES = PAGE_SIZE * MAX_PAGE;
/** 一覧のAPIで、続きがないことを表す状態コード。 */
const LIST_END_STATUSES = [400, 404, 422];

export type ZennArticle = {
  id: number;
  path: string;
  title: string;
  article_type: string;
  published_at: string;
  body_updated_at: string | null;
  liked_count: number;
  comments_count: number;
  bookmarked_count: number;
  body_letters_count: number;
  user: { id: number; username: string };
  publication: { name: string } | null;
};

export type ZennApi = {
  /** articlesはURL、ほかは名前。 */
  sitemap(): Promise<{
    articles: string[];
    publications: string[];
    authors: string[];
    bookAuthors: string[];
  }>;
  /** 記事の多い順のトピック名。 */
  topics(count: number): Promise<string[]>;
  /**
   * 最大100ページを読む。
   * 条件に合わない記事があるページまで読んだら、そこでやめる。
   */
  articles(conditions: Record<string, string>): Promise<ZennArticle[]>;
  /** 非公開や削除済みの記事は、undefinedを返す。 */
  article(slug: string): Promise<ZennArticle | undefined>;
};

/**
 * 記事が、執筆者とPublicationの条件に合うかを返す。
 * 存在しない名前の絞り込みは無視され、全体の記事が返るため、応答を照合する。
 */
export function matchesConditions(
  article: ZennArticle,
  { username, publication_name }: Record<string, string>,
): boolean {
  if (username !== undefined && article.user.username !== username) return false;
  return publication_name === undefined || article.publication?.name === publication_name;
}

/** ZennのAPIを作る。 */
export function createZennApi(client: Client): ZennApi {
  // --------------------------------------------------
  // サイトマップ
  // --------------------------------------------------

  /** サイトマップにあるURLを、言語の指定を除いて返す。 */
  async function locations(url: string): Promise<string[]> {
    const body = (await client.bytes(url, []))!;
    const isGzip = body[0] === 0x1f && body[1] === 0x8b;
    const xml = (isGzip ? gunzipSync(body) : body).toString("utf8");
    return Array.from(xml.matchAll(/<loc>([^<]*)<\/loc>/g), (match) => match[1]!.split("?")[0]!);
  }

  /** サイトマップから、記事のURLと、名前を集める。 */
  async function sitemap() {
    const files = await locations(`${ORIGIN}/sitemaps/_index.xml`);
    const read = async (kind: string) => {
      const pattern = new RegExp(`/${kind}\\d*\\.xml\\.gz$`);
      const lists = await Promise.all(files.filter((file) => pattern.test(file)).map(locations));
      return lists.flat();
    };
    const [articles, publicationUrls, userUrls, bookUrls] = await Promise.all(
      ["article", "publication", "user", "book"].map(read),
    );

    /** URLのパスを、/で区切った位置の部分を返す。 */
    const segment = (index: number) => (url: string) => new URL(url).pathname.split("/")[index]!;
    // Publicationは/p/{名前}、ほかは/{名前}で始まる。
    const publications = new Set(publicationUrls!.map(segment(2)));
    if (articles!.length === 0 || publications.size === 0) {
      throw new CommandError(
        "サイトマップから記事やPublicationを読み取れませんでした。形が変わった可能性があります。",
      );
    }
    const authors = new Set([...articles!, ...userUrls!].map(segment(1)));
    return {
      articles: articles!,
      publications: [...publications],
      authors: [...authors].filter((name) => !publications.has(name)),
      bookAuthors: [...new Set(bookUrls!.map(segment(1)))],
    };
  }

  // --------------------------------------------------
  // API
  // --------------------------------------------------

  /** 記事の多い順に、count件までのトピック名を読む。 */
  async function topics(count: number) {
    const names: string[] = [];
    for (let page: number | null = 1; page && names.length < count;) {
      const query = new URLSearchParams({ order: "count", count: "100", page: String(page) });
      const body: { topics: { name: string }[]; next_page: number | null } = (await client.json(
        `${ORIGIN}/api/topics?${query}`,
        [],
      ))!;
      names.push(...body.topics.map((topic) => topic.name));
      page = body.topics.length > 0 ? body.next_page : null;
    }
    return names.slice(0, count);
  }

  /** 条件に合う記事の一覧を、ページを進めて読む。 */
  async function articles(conditions: Record<string, string>) {
    const found: ZennArticle[] = [];
    for (let page: number | null = 1; page && page <= MAX_PAGE;) {
      const query: URLSearchParams = new URLSearchParams({
        ...conditions,
        count: String(PAGE_SIZE),
        page: String(page),
      });
      const body: { articles: ZennArticle[]; next_page: number | null } | undefined =
        await client.json(`${ORIGIN}/api/articles?${query}`, LIST_END_STATUSES);
      if (!body) break;
      found.push(...body.articles);
      const ignored: boolean = body.articles.some((item) => !matchesConditions(item, conditions));
      page = ignored ? null : body.next_page;
    }
    return found;
  }

  /** 記事を1件読む。 */
  async function article(slug: string) {
    // 非公開の記事には、403が返る。
    const body = await client.json<{ article: ZennArticle }>(
      `${ORIGIN}/api/articles/${slug}`,
      [403, 404],
    );
    return body?.article;
  }

  return { sitemap, topics, articles, article };
}
