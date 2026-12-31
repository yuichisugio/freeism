/**
 * Chromeウェブストアのサイトマップと詳細ページの読み方。
 * 詳細ページに埋め込まれた配列には項目名がなく、並びの位置で意味が決まる。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「Chromeウェブストア」
 * @see ./api.test.ts
 */
import { type Client, FetchError } from "../common/client.ts";
import { CommandError } from "../common/command.ts";
import { toUtc } from "../common/period.ts";
import { sitemapLocations } from "../common/sitemap.ts";

const ORIGIN = "https://chromewebstore.google.com";

/** 埋め込まれた種類の番号と、保存する名前。 */
const TYPES = {
  1: "extension",
  2: "theme",
  3: "hosted_app",
  4: "packaged_app",
} as const;

export type StoreItem = {
  id: string;
  type: (typeof TYPES)[keyof typeof TYPES];
  name: string;
  category: string | null;
  /** 1,000人以上は、ストアが丸めた数。 */
  users: number | null;
  ratingAverage: number | null;
  ratingCount: number | null;
  /** 最初の公開日のないものは、最終更新日。 */
  publishedAt: string;
  updatedAt: string;
  publisherId: string;
  publisherName: string;
  officialSite: string | null;
};

/**
 * 詳細ページのURLを返す。
 * アイテムの名前が変わっても、同じURLになる。
 */
export const itemUrl = (id: string) => `${ORIGIN}/detail/${id}`;

// --------------------------------------------------
// 詳細ページ
// --------------------------------------------------

/** 値がないか、typeの型であるかを返す。 */
const isOptional = (value: unknown, type: "string" | "number") =>
  value === null || value === undefined || typeof value === type;

/** [秒、ナノ秒]の配列を、日時にする。 */
const toTime = ([seconds]: number[]) => toUtc(new Date(seconds! * 1000).toISOString());

/**
 * 詳細ページから、アイテムと関連アイテムのIDを取り出す。
 * 削除されて中身がなければ、undefinedを返す。
 * 連絡先と説明文は、ここで捨てる。
 */
export function parsePage(
  id: string,
  html: string,
): { item: StoreItem; relatedIds: string[] } | undefined {
  const start = html.indexOf("AF_initDataCallback({key: 'ds:0'");
  if (start === -1) throw new FetchError(`${itemUrl(id)} に、アイテムのデータがありません`);
  const script = html.slice(html.indexOf("data:", start) + 5, html.indexOf("</script>", start));
  // 配列の後ろには、角かっこを含まない引数だけが続く。
  const data = JSON.parse(script.slice(0, script.lastIndexOf("]") + 1));
  if (data.length === 1 && (data[0] === 5 || data[0] === 7)) return undefined;

  const { 0: summary = [], 10: publisher, 14: updated, 22: related } = data;
  const type = TYPES[summary[12] as keyof typeof TYPES];
  const [name, category, officialSite] = [summary[2], summary[11]?.[0], summary[7]];
  const [users, ratingAverage, ratingCount] = [summary[14], summary[3], summary[4]];
  const { 5: publisherName, 10: publisherId } = publisher ?? [];
  const isExpected =
    summary[0] === id &&
    type !== undefined &&
    [name, category, officialSite, publisherName].every((value) => isOptional(value, "string")) &&
    [users, ratingAverage, ratingCount].every((value) => isOptional(value, "number")) &&
    isOptional(summary[17]?.[0], "number") &&
    typeof updated?.[0] === "number" &&
    typeof publisherId === "string";
  if (!isExpected) {
    // 1件だけなら飛ばして進み、ストアの改修なら続けて失敗して止まる。
    throw new FetchError(
      `${itemUrl(id)} のデータの並びが想定と違います。ストアの形が変わった可能性があります。`,
    );
  }

  return {
    item: {
      id,
      type,
      name: name ?? "",
      category: category ?? null,
      users: users ?? null,
      ratingAverage: ratingAverage ?? null,
      ratingCount: ratingCount ?? null,
      publishedAt: toTime(summary[17]?.length > 0 ? summary[17] : updated),
      updatedAt: toTime(updated),
      publisherId,
      publisherName: publisherName ?? "",
      officialSite: officialSite ?? null,
    },
    relatedIds: (related ?? []).map((item: [string]) => item[0]),
  };
}

// --------------------------------------------------
// 取得
// --------------------------------------------------

/** ストアの読み方を作る。 */
export function createStoreApi(client: Client) {
  /** サイトマップにあるURLを返す。 */
  async function sitemapUrls(url: string) {
    const urls = await sitemapLocations(client, url);
    if (urls.length === 0) {
      throw new CommandError(
        `サイトマップからURLを読み取れませんでした。形が変わった可能性があります: ${url}`,
      );
    }
    return urls;
  }

  return {
    /** サイトマップのファイルのURLを返す。 */
    sitemapFiles: () => sitemapUrls(`${ORIGIN}/sitemap`),

    /** サイトマップの1ファイルにある、アイテムのIDとURLを返す。 */
    async sitemapItems(file: string): Promise<{ id: string; url: string }[]> {
      return (await sitemapUrls(file)).map((url) => ({ id: url.split("/").at(-1)!, url }));
    },

    /**
     * 詳細ページを、英語の表示で読む。
     * urlは、サイトマップにあるURL。
     * 見られないアイテムは、undefinedを返す。
     */
    async item(id: string, url = itemUrl(id)) {
      const body = await client.bytes(`${url}?hl=en`);
      return body && parsePage(id, body.toString("utf8"));
    },
  };
}
