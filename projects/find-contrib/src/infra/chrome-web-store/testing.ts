/**
 * テスト用の偽のChromeウェブストア。
 * 本物で確かめた動きに合わせて答える。
 *
 * @see ./crawl.test.ts
 */
export type FakeItem = {
  id: string;
  /** 1は拡張機能、2はテーマ、3と4は旧Chromeアプリ。 */
  type?: number;
  name?: string | null;
  category?: string | null;
  users?: number | null;
  rating?: [average: number, count: number];
  /** nullなら、公開日のないアイテムにする。 */
  publishedAt?: string | null;
  updatedAt?: string;
  publisherId?: string;
  publisherName?: string | null;
  related?: string[];
};

export type FakeStore = {
  items?: FakeItem[];
  /** サイトマップにはなく、IDでだけ見つかるアイテム。 */
  unlisted?: FakeItem[];
  /** サイトマップにだけ残る、削除されたアイテムのID。 */
  deleted?: string[];
  /** 500を返すアイテムのID。 */
  failing?: string[];
  /** サイトマップのファイルの数。既定は1。 */
  files?: number;
};

const ORIGIN = "https://chromewebstore.google.com";

/** aからpまでの1文字を、32文字のIDにする。 */
export const storeId = (letter: string) => letter.repeat(32);

/** 日時を、ストアの[秒、ナノ秒]の形にする。 */
const time = (value: string) => [Date.parse(value) / 1000, 113_000_000];

/** positionsの位置にだけ値がある配列を作る。 */
function sparse(positions: Record<number, unknown>): unknown[] {
  const length = Math.max(...Object.keys(positions).map(Number)) + 1;
  return Array.from({ length }, (_, index) => positions[index] ?? null);
}

/**
 * 詳細ページに埋め込まれた配列を作る。
 * 保存しない説明文と連絡先も入れる。
 */
export function detail(item: FakeItem): unknown[] {
  const [average = null, count = null] = item.rating ?? [];
  const { name = "名前", publisherName = "作者", publishedAt = "2026-11-03T01:23:45Z" } = item;
  const summary = sparse({
    0: item.id,
    2: name,
    3: average,
    4: count,
    7: "example.com",
    11: item.category === null ? null : [item.category ?? "productivity/tools", null, 14],
    12: item.type ?? 1,
    14: item.users === undefined ? 10 : item.users,
    17: publishedAt === null ? [] : time(publishedAt),
    18: '{"manifest_version": 3}',
  });
  const publisher = sparse({
    0: "secret@example.com",
    1: "秘密の住所",
    5: publisherName,
    6: "秘密の氏名",
    7: "秘密の会社",
    9: "+81-00-0000-0000",
    10: item.publisherId ?? "u1",
  });
  return sparse({
    0: summary,
    6: "説明文に ]、data:、sideChannel: {}}); が入る",
    10: publisher,
    14: time(item.updatedAt ?? "2026-12-01T00:00:00Z"),
    22: (item.related ?? []).map((id) => [id, null, "関連アイテム"]),
  });
}

/** 配列を、ストアと同じ形でHTMLに埋め込む。 */
export function page(data: unknown[]): string {
  const json = JSON.stringify(data).replaceAll("<", "\\u003c");
  const tail = data.length === 1 ? ",errorHasStatus: true," : ", sideChannel: {}";
  return [
    "<html><script>AF_initDataCallback({key: 'ds:1', hash: '1', data:[1], sideChannel: {}});</script>",
    `<script>AF_initDataCallback({key: 'ds:0', hash: '2', data:${json}${tail}});</script>`,
    "<script>window.x = [1];</script></html>",
  ].join("\n");
}

/** 偽のfetchと、受けたURLの記録を返す。 */
export function fakeStore(data: FakeStore): { fetch: typeof fetch; requests: string[] } {
  const listed = data.items ?? [];
  const all = [...listed, ...(data.unlisted ?? [])];
  const { files = 1 } = data;
  const requests: string[] = [];

  /** 言語ごとのURLも付けた、サイトマップの1ファイルを返す。 */
  function shard(ids: string[]): Response {
    const urls = ids.map((id) => {
      const url = `${ORIGIN}/detail/slug/${id}`;
      return `<url><loc>${url}</loc><xhtml:link href="${url}?hl=en" hreflang="en"/></url>`;
    });
    return new Response(`<urlset>${urls.join("")}</urlset>`);
  }

  const send = async (input: string | URL | Request): Promise<Response> => {
    const url = String(input);
    requests.push(url);
    const { pathname, search } = new URL(url);
    if (pathname === "/sitemap" && search === "") {
      const locs = Array.from(
        { length: files },
        (_, n) => `<sitemap><loc>${ORIGIN}/sitemap?shard=${n}</loc></sitemap>`,
      );
      return new Response(`<sitemapindex>${locs.join("")}</sitemapindex>`);
    }
    if (pathname === "/sitemap") {
      const file = Number(search.at(-1));
      if (file >= files) return new Response(null, { status: 404 });
      const ids = [...listed.map(({ id }) => id), ...(data.deleted ?? [])];
      return shard(ids.filter((_, index) => index % files === file));
    }
    const id = pathname.split("/").at(-1)!;
    if (data.failing?.includes(id)) return new Response(null, { status: 500 });
    const found = all.find((item) => item.id === id);
    return new Response(page(found ? detail(found) : [7]));
  };
  return { fetch: send as typeof fetch, requests };
}
