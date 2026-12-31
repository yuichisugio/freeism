/** @see ./crawl.ts */
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createClient } from "../common/client.ts";
import { openDatabase } from "../common/database.ts";
import type { Period } from "../common/period.ts";
import { stopAfter } from "../common/testing.ts";
import { clientOptions, type Donation } from "./api.ts";
import { crawlOpenCollective } from "./crawl.ts";
import { coverage } from "./source.ts";
import { donation, fakeOpenCollective } from "./testing.ts";

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

// --------------------------------------------------
// 実行と読み取り
// --------------------------------------------------

const month = (from: string, to = from): Period => ({ all: false, from, to });
const open = () => openDatabase(":memory:", new URL("./schema.sql", import.meta.url));

/** 偽のOpen Collectiveを読み、受けた変数を返す。 */
async function crawl(
  db: DatabaseSync,
  donations: Donation[],
  { period = month("2026-11"), limit = Infinity }: { period?: Period; limit?: number } = {},
) {
  const { fetch, requests } = fakeOpenCollective({ donations });
  const client = createClient({ requestsPerSecond: 1e6, fetch, sleep: async () => {} });
  try {
    await crawlOpenCollective({
      db,
      client: stopAfter(client, limit),
      period,
      now: () => new Date("2026-12-05T00:00:00Z"),
    });
  } catch (error) {
    if ((error as Error).message !== "中断") throw error;
  }
  return requests;
}

const idsOf = (db: DatabaseSync) =>
  db
    .prepare("SELECT id FROM donations ORDER BY created_at, id")
    .all()
    .map(({ id }) => id as string);

const account = (id: string, changes: Partial<Donation["fromAccount"]> = {}) => ({
  id: `${id}-id`,
  slug: id,
  isIncognito: false,
  socialLinks: [],
  ...changes,
});

describe("月ごとの取得", () => {
  it("使う項目だけを保存する", async () => {
    const db = open();
    const github = { type: "GITHUB", url: "https://github.com/erin-gh" };
    await crawl(db, [
      donation("a", "2026-11-03T01:23:45.678Z", {
        cents: 1234,
        isRefunded: true,
        fromAccount: account("erin", { isIncognito: true, socialLinks: [github] }),
      }),
    ]);
    expect(db.prepare("SELECT * FROM donations").all()).toEqual([
      {
        id: "a",
        created_at: "2026-11-03T01:23:45Z",
        amount_cents: 1234,
        refunded: 1,
        donor_id: "erin-id",
        recipient_id: "hono-id",
        fetched_at: "2026-12-05T00:00:00.000Z",
      },
    ]);
    expect(db.prepare("SELECT * FROM donors").all()).toEqual([
      { id: "erin-id", slug: "erin", incognito: 1, guest: 0, github_username: "erin-gh" },
    ]);
    expect(db.prepare("SELECT * FROM recipients").all()).toEqual([
      { id: "hono-id", slug: "hono", repository_url: "https://github.com/honojs/hono" },
    ]);
  });

  it("月の両端の寄付を、正しい月に入れる", async () => {
    const db = open();
    const requests = await crawl(db, [
      donation("before", "2026-10-31T23:59:59.999Z"),
      donation("first", "2026-11-01T00:00:00.000Z"),
      donation("last", "2026-11-30T23:59:59.999Z"),
      donation("after", "2026-12-01T00:00:00.000Z"),
    ]);
    expect(idsOf(db)).toEqual(["first", "last"]);
    expect(requests).toHaveLength(1);
    expect(coverage(db).missing("2026-10", "2026-12")).toEqual(["2026-10", "2026-12"]);
  });

  it("1か月に1,001件以上あれば、続きを読む", async () => {
    const db = open();
    const donations = Array.from({ length: 1001 }, (_, index) =>
      donation(String(index), new Date(Date.parse("2026-11-02") + index * 1000).toISOString()),
    );
    const requests = await crawl(db, donations);
    expect(idsOf(db)).toHaveLength(1001);
    expect(requests.map(({ offset }) => offset)).toEqual([0, 1000]);
  });

  it("途中で止めて動かし直すと、終わった月を読まない", async () => {
    const db = open();
    const donations = ["09", "10", "11"].map((name) => donation(name, `2026-${name}-05T00:00:00Z`));
    const period = month("2026-09", "2026-11");
    await crawl(db, donations, { period, limit: 2 });
    expect(coverage(db).missing("2026-09", "2026-11")).toHaveLength(1);
    expect(await crawl(db, donations, { period })).toHaveLength(1);
    expect(idsOf(db)).toEqual(["09", "10", "11"]);
  });

  it("全期間は、最初の寄付がある月から、終わった最後の月まで読む", async () => {
    const db = open();
    const requests = await crawl(db, [], { period: { all: true } });
    expect(requests).toHaveLength(11 * 12);
    const dates = requests.map(({ dateFrom }) => dateFrom.slice(0, 7)).toSorted();
    expect([dates[0], dates.at(-1)]).toEqual(["2015-12", "2026-11"]);
    expect(coverage(db).all).toEqual({ from: "2015-12", to: "2026-11" });
  });

  it("ドル以外の金額が返ったら、保存せずに止まる", async () => {
    const db = open();
    const euro = { amountInHostCurrency: { valueInCents: 100, currency: "EUR" } };
    const crawling = crawl(db, [donation("a", "2026-11-03T00:00:00Z", euro)]);
    await expect(crawling).rejects.toThrow("EUR");
    expect(idsOf(db)).toEqual([]);
  });
});

describe("寄付した人の種類", () => {
  it.each([
    ["登録せずに寄付した人", { isGuest: true }, 1],
    ["登録した人", { isGuest: false }, 0],
    ["項目のない団体", {}, 0],
  ])("%sを見分けられる", async (_case, changes, guest) => {
    const db = open();
    const fromAccount = account("someone", changes);
    await crawl(db, [donation("a", "2026-11-03T00:00:00Z", { fromAccount })]);
    expect(db.prepare("SELECT guest FROM donors").get()).toEqual({ guest });
  });
});

describe("GitHub名", () => {
  it.each([
    ["https://github.com/erin-gh", "erin-gh"],
    ["https://www.github.com/erin-gh/", "erin-gh"],
    ["http://github.com/erin-gh?tab=repositories", "erin-gh"],
    ["https://github.com/erin-gh/some-repository", null],
    ["https://github.com/orgs/erin", null],
    ["https://gitlab.com/erin-gh", null],
    ["github", null],
  ])("人のURLからだけ取り出す: %s", async (url, expected) => {
    const db = open();
    const links = [
      { type: "WEBSITE", url: "https://github.com/website" },
      { type: "GITHUB", url },
    ];
    const fromAccount = account("erin", { socialLinks: links });
    await crawl(db, [donation("a", "2026-11-03T00:00:00Z", { fromAccount })]);
    expect(db.prepare("SELECT github_username AS name FROM donors").get()).toEqual({
      name: expected,
    });
  });
});

describe("clientOptions", () => {
  it("トークンがなければ7秒に1回、あれば毎秒1回にして、ヘッダーで送る", () => {
    expect(clientOptions(undefined)).toMatchObject({ requestsPerSecond: 1 / 7 });
    expect(clientOptions(undefined).headers!("")).toEqual({});
    expect(clientOptions("test-token")).toMatchObject({ requestsPerSecond: 1 });
    expect(clientOptions("test-token").headers!("")).toEqual({ "Personal-Token": "test-token" });
  });
});
