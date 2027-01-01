/** @see ./crawl.ts */
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { type Client, createClient } from "../common/client.ts";
import { CommandError } from "../common/command.ts";
import { openDatabase } from "../common/database.ts";
import { stopAfter } from "../common/testing.ts";
import { namedCoverage, roundCoverage } from "../common/units.ts";
import { crawlChromeWebStore } from "./crawl.ts";
import { type FakeStore, fakeStore, storeId } from "./testing.ts";

const [a, b, c, d] = ["a", "b", "c", "d"].map(storeId) as [string, string, string, string];
const open = () => openDatabase(":memory:", new URL("./schema.sql", import.meta.url));
type Database = ReturnType<typeof open>;

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** 偽のストアから集め、受けたURLを返す。 */
async function crawl(
  db: Database,
  data: FakeStore,
  {
    ids,
    now = "2026-12-31T00:00:00Z",
    limit = Infinity,
    months,
    refreshBefore,
  }: {
    ids?: string[];
    now?: string;
    limit?: number;
    months?: { from: string; to: string };
    refreshBefore?: string;
  } = {},
) {
  const store = fakeStore(data);
  const client: Client = createClient({
    requestsPerSecond: 1e6,
    fetch: store.fetch,
    sleep: async () => {},
  });
  const done = crawlChromeWebStore({
    db,
    client: stopAfter(client, limit),
    ids,
    months,
    refreshBefore,
    now: () => new Date(now),
  });
  return {
    requests: store.requests,
    error: await done.then(
      () => undefined,
      (error) => error,
    ),
  };
}

/** 保存したアイテムのIDを返す。 */
const saved = (db: Database) =>
  db
    .prepare("SELECT id FROM items ORDER BY id")
    .all()
    .map((row) => row.id);
/** 詳細ページのURLだけを、IDにして返す。 */
const readIds = (requests: string[]) =>
  requests
    .filter((url) => url.includes("/detail/"))
    .map((url) => new URL(url).pathname.split("/").at(-1))
    .sort();

describe("crawlChromeWebStore", () => {
  it("サイトマップと、関連アイテムにだけあるアイテムを集める", async () => {
    const db = open();
    const { requests, error } = await crawl(db, {
      items: [
        { id: a, related: [b, c] },
        { id: b, type: 2 },
      ],
      unlisted: [{ id: c, related: [a] }],
      deleted: [d],
    });
    expect(error).toBeUndefined();
    expect(saved(db)).toEqual([a, b, c]);
    expect(readIds(requests)).toEqual([a, b, c, d]);
    expect(roundCoverage(db).all).toEqual({ from: "", to: "2026-11" });
  });

  it("サイトマップにあるものは、転送のないURLを英語で読む", async () => {
    const { requests } = await crawl(open(), { items: [{ id: a }] });
    expect(requests).toContain(`https://chromewebstore.google.com/detail/slug/${a}?hl=en`);
  });

  it("途中で止めても、続きから読み、止めなかったときと同じ中身になる", async () => {
    const data = { items: [a, b, c, d].map((id) => ({ id })), files: 2 };
    const [stopped, whole] = [open(), open()];
    const requests: string[] = [];
    // サイトマップの途中と、アイテムの途中で止める。
    for (const limit of [2, 3, Infinity]) {
      const result = await crawl(stopped, data, { limit });
      requests.push(...result.requests);
      expect(result.error === undefined).toBe(limit === Infinity);
      expect(roundCoverage(stopped).all === undefined).toBe(limit !== Infinity);
    }
    expect(requests.filter((url) => url.includes("/sitemap"))).toHaveLength(3);
    expect(readIds(requests)).toEqual([a, b, c, d]);

    await crawl(whole, data);
    const rows = (db: Database) => db.prepare("SELECT * FROM items ORDER BY id").all();
    expect(rows(stopped)).toEqual(rows(whole));
  });

  it("次の回では、サイトマップのファイルが減っても、すべてを読み直し、削除されたアイテムを消す", async () => {
    const db = open();
    await crawl(db, { items: [{ id: a, users: 1 }, { id: b }], files: 2 });
    const { requests, error } = await crawl(
      db,
      { items: [{ id: a, users: 2 }] },
      { now: "2027-01-05T00:00:00Z" },
    );
    expect(error).toBeUndefined();
    expect(readIds(requests)).toEqual([a, b]);
    expect(db.prepare("SELECT id, users FROM items").all()).toEqual([{ id: a, users: 2 }]);
  });

  it("月を指定した読み直しでは、その月に公開された拡張機能だけを読み、回には数えない", async () => {
    const db = open();
    const items = (users: number) => [
      { id: a, users },
      { id: b, users, publishedAt: "2026-10-03T00:00:00Z" },
      { id: c, users, type: 2 },
    ];
    await crawl(db, { items: items(1) }, { now: "2026-12-10T00:00:00Z" });
    const options = {
      months: { from: "2026-11", to: "2026-11" },
      refreshBefore: "2026-12-30T00:00:00.000Z",
    };
    const { requests } = await crawl(db, { items: items(5) }, options);
    expect(requests).toHaveLength(1);
    expect(readIds(requests)).toEqual([a]);
    expect(db.prepare("SELECT users FROM items ORDER BY id").all()).toEqual([
      { users: 5 },
      { users: 1 },
      { users: 1 },
    ]);
    expect((await crawl(db, { items: items(9) }, options)).requests).toEqual([]);
    expect((await crawl(open(), {}, options)).error.message).toContain("--all");
  });

  it("対象と月の両方を指定した読み直しでは、対象の拡張機能だけを読む", async () => {
    const db = open();
    await crawl(db, { items: [{ id: a }, { id: b }] }, { now: "2026-12-10T00:00:00Z" });
    const { requests } = await crawl(
      db,
      { items: [{ id: a }, { id: b }] },
      {
        ids: [a],
        months: { from: "2026-11", to: "2026-11" },
        refreshBefore: "2026-12-30T00:00:00.000Z",
      },
    );
    expect(readIds(requests)).toEqual([a]);
  });

  it("月を指定した読み直しで見られなくなった拡張機能は、前の数を残す", async () => {
    const db = open();
    await crawl(db, { items: [{ id: a, users: 1 }] }, { now: "2026-12-10T00:00:00Z" });
    const { requests } = await crawl(
      db,
      { items: [] },
      {
        months: { from: "2026-11", to: "2026-11" },
        refreshBefore: "2026-12-30T00:00:00.000Z",
      },
    );
    expect(readIds(requests)).toEqual([a]);
    expect(db.prepare("SELECT id, users FROM items").all()).toEqual([{ id: a, users: 1 }]);
  });

  it("全体の読み直しは、同じ月でも新しい回を始める", async () => {
    const db = open();
    await crawl(db, { items: [{ id: a, users: 1 }] }, { now: "2026-12-10T00:00:00Z" });
    await crawl(
      db,
      { items: [{ id: a, users: 5 }] },
      { refreshBefore: "2026-12-30T00:00:00.000Z" },
    );
    expect(db.prepare("SELECT users FROM items").all()).toEqual([{ users: 5 }]);
  });

  it("読めないアイテムがあれば、ほかを読み終えてから、それを表示して終わる", async () => {
    const db = open();
    const { error } = await crawl(db, { items: [{ id: a }, { id: b }], failing: [a] });
    expect(error).toBeInstanceOf(CommandError);
    expect(error.message).toContain(`item ${a}`);
    expect(saved(db)).toEqual([b]);
    expect(roundCoverage(db).all).toBeUndefined();
  });

  it("形の違うアイテムが1件あっても、ほかを読み終えてから、それを表示して終わる", async () => {
    const db = open();
    const { error } = await crawl(db, { items: [{ id: a, type: 9 }, { id: b }, { id: c }] });
    expect(error.message).toContain(`item ${a}`);
    expect(saved(db)).toEqual([b, c]);
    expect(roundCoverage(db).all).toBeUndefined();
  });

  it("サイトマップが空なら、エラーにして回を終えない", async () => {
    const db = open();
    const { error } = await crawl(db, {});
    expect(error).toBeInstanceOf(CommandError);
    expect(roundCoverage(db).all).toBeUndefined();
  });

  it("連絡先と説明文を保存しない", async () => {
    const db = open();
    await crawl(db, { items: [{ id: a }] });
    const tables = ["items", "sitemap_items", "units", "rounds"];
    const everything = JSON.stringify(
      tables.map((name) => db.prepare(`SELECT * FROM ${name}`).all()),
    );
    expect(everything).toContain("作者");
    expect(everything).not.toMatch(/secret@|秘密|\+81|説明文/);
  });

  it("メールアドレスを表示名にしている作者の名前は、空にする", async () => {
    const db = open();
    const names = ["alice@example.com", "作者 <bob@mail.example.co.jp>", "@carol", "dave"];
    await crawl(db, { items: [a, b, c, d].map((id, n) => ({ id, publisherName: names[n]! })) });
    const rows = db.prepare("SELECT publisher_name FROM items ORDER BY id").all();
    expect(rows.map((row) => row.publisher_name)).toEqual(["", "", "@carol", "dave"]);
  });

  describe("idsを渡したとき", () => {
    const data = { items: [{ id: a, related: [c] }, { id: b }], unlisted: [{ id: c }] };

    it("そのアイテムだけを読み、回を作らない", async () => {
      const db = open();
      const { requests } = await crawl(db, data, { ids: [a] });
      expect(requests).toHaveLength(1);
      expect(saved(db)).toEqual([a]);
      expect(db.prepare("SELECT * FROM rounds").all()).toEqual([]);
    });

    it("今月に読んだものは読まず、前の月に読んだものは読み直す", async () => {
      const db = open();
      await crawl(db, data, { ids: [a], now: "2026-12-31T00:00:00Z" });
      const same = await crawl(db, data, { ids: [a, b], now: "2026-12-31T01:00:00Z" });
      expect(readIds(same.requests)).toEqual([b]);
      const next = await crawl(db, data, { ids: [a, b], now: "2027-01-01T00:00:00Z" });
      expect(readIds(next.requests)).toEqual([a, b]);
    });
  });
});

describe("指定したアイテムの、取得が終わっている期間", () => {
  it("すべて読んでいれば、いちばん古く読んだ日の前の月までを、終わったとみなす", async () => {
    const db = open();
    const data = { items: [{ id: a }], deleted: [b] };
    await crawl(db, data, { ids: [a], now: "2026-11-30T00:00:00Z" });
    expect(namedCoverage(db, "item", [a, b]).all).toBeUndefined();
    await crawl(db, data, { ids: [b], now: "2026-12-31T00:00:00Z" });
    expect(namedCoverage(db, "item", [a, b]).all).toEqual({ from: "", to: "2026-10" });
    expect(namedCoverage(db, "item", [b, b]).all).toEqual({ from: "", to: "2026-11" });
  });
});
