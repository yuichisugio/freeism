/**
 * Qiitaの応答の型と、公式のAPI v2とサイトマップの読み方。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「Qiita」
 * @see https://qiita.com/api/v2/docs
 * @see ./api.test.ts
 * @see ./crawl.test.ts
 */
import type { Client } from "../common/client.ts";
import { CommandError } from "../common/command.ts";
import { sitemapLocations } from "../common/sitemap.ts";

export const ORIGIN = "https://qiita.com";
const API = `${ORIGIN}/api/v2`;
const SITEMAP_INDEX = "https://cdn.qiita.com/sitemap-https/sitemap.xml.gz";
/** 1ページの件数の上限。 */
const PAGE_SIZE = 100;
/** 1つの条件で読める記事の上限。 */
const MAX_ITEMS = PAGE_SIZE * 100;

/** 応答のうち、保存に使う項目。 */
export type QiitaItem = {
  id: string;
  url: string;
  title: string;
  created_at: string;
  updated_at: string;
  likes_count: number;
  stocks_count: number;
  comments_count: number;
  slide: boolean;
  organization_url_name: string | null;
  tags: { name: string }[];
  user: { id: string; permanent_id: number; github_login_name: string | null };
};

export type QiitaApi = {
  /** 日本時間の1日（YYYY-MM-DD）に作られた記事を、すべて読む。 */
  day(date: string): Promise<QiitaItem[]>;
  /** 日本時間でfromからtoまで（両端を含む）に作られた記事の件数を返す。 */
  count(from: string, to: string): Promise<number>;
  /** 見られない記事は、undefinedを返す。 */
  item(id: string): Promise<QiitaItem | undefined>;
  /** サイトマップにある記事のIDを、ファイルごとに返す。 */
  sitemapIds(): AsyncGenerator<string[]>;
};

// --------------------------------------------------
// 通信の設定
// --------------------------------------------------

/** トークンを、QiitaのAPIにだけ送るヘッダーを作る。 */
export function authorization(token: string | undefined) {
  return (url: string): Record<string, string> =>
    token && url.startsWith(`${API}/`) ? { Authorization: `Bearer ${token}` } : {};
}

/** 回数を使い切っていれば、回数が戻る時刻（ミリ秒）を返す。 */
export function quotaResetAt(headers: Headers): number | undefined {
  return headers.get("rate-remaining") === "0"
    ? Number(headers.get("rate-reset")) * 1000
    : undefined;
}

// --------------------------------------------------
// 日付
// --------------------------------------------------

/** 日付の次の日を返す。 */
export function nextDay(date: string): string {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

/** fromからtoまでの日付を、両端を含めて返す。 */
export function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day <= to; day = nextDay(day)) days.push(day);
  return days;
}

/** 時刻の、日本時間の日付を返す。 */
export function japaneseDate(time: Date): string {
  return new Date(time.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// --------------------------------------------------
// API
// --------------------------------------------------

/** QiitaのAPIを作る。 */
export function createQiitaApi(client: Client): QiitaApi {
  /** 日本時間でfromからtoまでに作られた記事の、1ページ分と総件数を読む。 */
  async function search(from: string, to: string, page: number, pageSize: number) {
    const query = new URLSearchParams({
      page: String(page),
      per_page: String(pageSize),
      query: `created:>=${from} created:<${nextDay(to)}`,
    });
    const { body, headers } = await client.page<QiitaItem[]>(`${API}/items?${query}`);
    const total = headers.get("total-count");
    if (total === null) {
      throw new CommandError("Qiitaの応答に総件数がありません。形が変わった可能性があります。");
    }
    return { items: body, total: Number(total) };
  }

  const count = async (from: string, to: string) => (await search(from, to, 1, 1)).total;

  /**
   * 1日の記事を、最後のページまで読む。
   * 今日の記事は読む間にも増えるため、総件数はページごとに読み直す。
   */
  async function day(date: string) {
    const items: QiitaItem[] = [];
    let total = 1;
    for (let page = 1; (page - 1) * PAGE_SIZE < total; page++) {
      const found = await search(date, date, page, PAGE_SIZE);
      total = found.total;
      if (total > MAX_ITEMS) {
        throw new CommandError(
          `${date}の記事が${total}件あり、検索で読める${MAX_ITEMS}件を超えています。`,
        );
      }
      items.push(...found.items);
    }
    return items;
  }

  const item = (id: string) => client.json<QiitaItem>(`${API}/items/${id}`);

  /** サイトマップを、1ファイルずつ読む。 */
  async function* sitemapIds() {
    let count = 0;
    for (const file of await sitemapLocations(client, SITEMAP_INDEX)) {
      const urls = await sitemapLocations(client, file);
      const ids = urls.flatMap((url) => /\/items\/([0-9a-f]+)$/.exec(url)?.[1] ?? []);
      count += ids.length;
      yield ids;
    }
    if (count === 0) {
      throw new CommandError(
        "サイトマップから記事を読み取れませんでした。形が変わった可能性があります。",
      );
    }
  }

  return { day, count, item, sitemapIds };
}
