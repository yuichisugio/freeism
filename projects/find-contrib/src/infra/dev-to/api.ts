/**
 * dev.toのAPIのURLと、応答の型。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「dev.to」
 * @see ./api.test.ts
 */
import { type Client, createClient, FetchError } from "../common/client.ts";
import { nextDay } from "../common/period.ts";

export const ORIGIN = "https://dev.to";

/** 一覧の1ページの件数の、最小と最大。 */
const MIN_PAGE_SIZE = 901;
const MAX_PAGE_SIZE = 1000;
/**
 * タグの一覧の1ページの件数。
 * よく使われる1000では、ほかの人が読んだときの古い写しが返りやすい。
 */
const TAG_PAGE_SIZE = 999;
/** 次に読む範囲を、読みたい位置より前から始める件数。 */
const OVERLAP = 20;
/** 離れた位置を探すときに、手前に寄せる割合。 */
const MARGIN = 0.02;
/** 1か所を探すときに、読み直す回数の上限。 */
const MAX_SEEKS = 30;

/** 記事のうち、使う項目。 */
export type DevToArticle = {
  id: number;
  url: string;
  title: string;
  /** 秒までのUTC。 */
  published_at: string;
  public_reactions_count: number;
  /** 小文字のタグ。 */
  tag_list: string[];
  user: { username: string; github_username: string | null };
};

/** 一覧の一部。 */
type Window = { position: number; articles: DevToArticle[]; isLast: boolean };

/** dev.toを読むクライアントの設定を返す。 */
export function clientOptions(key: string | undefined): Parameters<typeof createClient>[0] {
  return {
    requestsPerSecond: 1,
    headers: () => ({
      Accept: "application/vnd.forem.api-v1+json",
      ...(key && { "api-key": key }),
    }),
    stopReason: async ({ status }) =>
      status === 401 && !key
        ? "30,000件より先の記事を読むには、環境変数のDEV_TO_API_KEYが必要です。"
        : undefined,
  };
}

/**
 * dev.toから読む関数を作る。
 * 1日の記事は、新しい日から順に読むと、前の日が終わった位置から続ける。
 */
export function createDevToApi(client: Client) {
  // --------------------------------------------------
  // 新しい順の一覧
  // --------------------------------------------------

  /**
   * 読んだURL。
   * 同じURLはCDNの同じ写しが返るため、二度は読まない。
   */
  const read = new Set<string>();
  /** 最後に読んだ範囲。 */
  let current: Window | undefined;

  /** targetの位置を含み、targetのすぐ前から始まる範囲を読む。 */
  async function readWindow(target: number): Promise<Window> {
    let best: { url: string; position: number; size: number } | undefined;
    for (let size = MIN_PAGE_SIZE; size <= MAX_PAGE_SIZE; size++) {
      const index = Math.floor(target / size);
      const position = index * size;
      const url = `${ORIGIN}/api/articles/latest?per_page=${size}&page=${index + 1}`;
      if (!read.has(url) && position > (best?.position ?? -1)) best = { url, position, size };
    }
    if (!best) throw new FetchError("dev.toの一覧の、新しい写しを読めませんでした");

    read.add(best.url);
    const articles = (await client.json<DevToArticle[]>(best.url, []))!;
    return { position: best.position, articles, isLast: articles.length < best.size };
  }

  /**
   * timeより新しい記事から始まり、timeより古い記事か一覧の終わりまでが入る範囲を返す。
   * 日付で探せないため、読んだ範囲の記事の間隔から、位置を見積もって近づく。
   */
  async function windowAround(time: string): Promise<DevToArticle[]> {
    current ??= await readWindow(0);
    for (let seeks = 0; seeks < MAX_SEEKS; seeks++) {
      const { position, articles, isLast } = current;
      const first = articles[0]!.published_at;
      const last = articles.at(-1)!.published_at;
      if (first > time && (last < time || isLast)) return articles;

      const interval = Math.max((Date.parse(first) - Date.parse(last)) / articles.length, 1);
      const distance = (Date.parse(first) - Date.parse(time)) / interval;
      let target = Math.max(
        0,
        Math.floor(position + distance - Math.abs(distance) * MARGIN - OVERLAP),
      );
      let window = await readWindow(target);
      // 一覧の終わりを過ぎたら、読めた位置との間に戻る。
      while (window.articles.length === 0) {
        target = Math.floor((position + target) / 2);
        window = await readWindow(target);
      }
      current = window;
    }
    throw new FetchError(`dev.toの一覧で、${time}の位置が見つかりませんでした`);
  }

  return {
    /**
     * 1日（UTC）に公開された記事を返す。
     * 古い写しや、読む間の増減で抜けないように、範囲を重ねながら読む。
     */
    async day(date: string): Promise<DevToArticle[]> {
      const since = `${date}T00:00:00Z`;
      const until = `${nextDay(date)}T00:00:00Z`;
      const found = new Map<number, DevToArticle>();
      for (let time = until; time >= since;) {
        const articles = await windowAround(time);
        for (const article of articles) {
          const { id, published_at: publishedAt } = article;
          if (publishedAt >= since && publishedAt < until) found.set(id, article);
        }
        if (current!.isLast) break;
        time = articles.at(-1)!.published_at;
      }
      return [...found.values()];
    },

    /**
     * タグの付いた記事を、全期間から返す。
     * 使えない文字を含むタグは404になるため、記事がないものとする。
     */
    async tagged(tag: string): Promise<DevToArticle[]> {
      const found = new Map<number, DevToArticle>();
      for (let page = 1; ; page++) {
        const query = `tag=${encodeURIComponent(tag)}&per_page=${TAG_PAGE_SIZE}&page=${page}`;
        const articles =
          (await client.json<DevToArticle[]>(`${ORIGIN}/api/articles?${query}`)) ?? [];
        for (const article of articles) found.set(article.id, article);
        if (articles.length < TAG_PAGE_SIZE) return [...found.values()];
      }
    },
  };
}
