/** @see ./import-csv.ts */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createClient } from "../common/client.ts";
import { openDatabase } from "../common/database.ts";
import { target } from "../common/testing.ts";
import type { Donation } from "./api.ts";
import { crawlOpenCollective } from "./crawl.ts";
import { importDonations } from "./import-csv.ts";
import { donationCoverage } from "./source.ts";
import { donation, fakeOpenCollective, recipient } from "./testing.ts";

let folder: string;
let db: DatabaseSync;
let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "open-collective-import-"));
  db = openDatabase(":memory:", new URL("./schema.sql", import.meta.url));
  log = vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  rmSync(folder, { recursive: true });
  vi.restoreAllMocks();
});

// --------------------------------------------------
// データと実行
// --------------------------------------------------

/** 取引のCSVの1行を作る。 */
const row = (group: string, createdAt: string, changes: Record<string, string> = {}) => ({
  legacyId: "1",
  group,
  type: "CREDIT",
  kind: "CONTRIBUTION",
  account_slug: "hono",
  opposite_slug: "erin",
  host_slug: "opensource",
  description: "捨てる説明",
  amount: "20.0",
  currency: "USD",
  createdAt,
  isRefund: "false",
  isRefunded: "false",
  ...changes,
});

const ACCOUNTS = [
  { id: "hono-id", slug: "hono", links: "https://hono.dev https://github.com/honojs/hono" },
  { id: "erin-id", slug: "erin", links: "https://github.com/erin-gh" },
  { id: "registered-id", slug: "guest-registered", links: "" },
];

/** 行をCSVに書き、パスを返す。 */
function write(name: string, rows: Record<string, string>[]): string {
  const path = join(folder, name);
  const lines = [Object.keys(rows[0]!), ...rows.map((one) => Object.values(one))];
  writeFileSync(path, lines.map((line) => `${line.join(",")}\n`).join(""));
  return path;
}

/** 2016年1月までに取得したCSVとして取り込み、受けた問い合わせを返す。 */
async function run(
  rows: Record<string, string>[],
  { online = [], rates }: { online?: Donation[]; rates?: Record<string, number> } = {},
) {
  const { fetch, requests } = fakeOpenCollective({ donations: online, rates });
  await importDonations({
    db,
    client: createClient({ requestsPerSecond: 1e6, fetch, sleep: async () => {} }),
    transactions: write("transactions.csv", rows),
    accounts: write("accounts.csv", ACCOUNTS),
    fetchedAt: new Date("2016-02-10T00:00:00Z"),
  });
  return requests;
}

const missing = () => donationCoverage(db, null).missing("2015-12", "2016-02");
const donations = () => db.prepare("SELECT * FROM donations ORDER BY id").all();
const messages = () => log.mock.calls.flat().join("\n");

// --------------------------------------------------
// テスト
// --------------------------------------------------

describe("importDonations", () => {
  it("寄付と、寄付した人と寄付先を、取得したときと同じ形で保存する", async () => {
    await run([
      row("a", "2015-12-15T01:23:45.678Z", { amount: "12.34", isRefunded: "true" }),
      row("b", "2015-12-16T00:00:00Z", { opposite_slug: "guest-1" }),
      row("c", "2015-12-17T00:00:00Z", { opposite_slug: "incognito-2" }),
      row("d", "2015-12-18T00:00:00Z", { opposite_slug: "gone" }),
    ]);
    expect(donations()[0]).toEqual({
      id: "a",
      created_at: "2015-12-15T01:23:45Z",
      amount_cents: 1234,
      refunded: 1,
      donor_id: "erin-id",
      recipient_id: "hono-id",
      host: "opensource",
      fetched_at: "2016-02-10T00:00:00.000Z",
    });
    expect(db.prepare("SELECT * FROM donors ORDER BY slug").all()).toEqual([
      { id: "erin-id", slug: "erin", incognito: 0, guest: 0, github_username: "erin-gh" },
      { id: "gone", slug: "gone", incognito: 0, guest: 0, github_username: null },
      { id: "guest-1", slug: "guest-1", incognito: 0, guest: 1, github_username: null },
      { id: "incognito-2", slug: "incognito-2", incognito: 1, guest: 0, github_username: null },
    ]);
    expect(db.prepare("SELECT * FROM recipients").all()).toEqual([
      { id: "hono-id", slug: "hono", repository_url: "https://github.com/honojs/hono" },
    ]);
  });

  it("名前がguest-から始まっていても、アカウントの一覧にある人は、登録した人とする", async () => {
    await run([row("a", "2015-12-15T00:00:00Z", { opposite_slug: "guest-registered" })]);
    expect(db.prepare("SELECT id, incognito, guest FROM donors").all()).toEqual([
      { id: "registered-id", incognito: 0, guest: 0 },
    ]);
  });

  it("opensourceが預かる、返金でない寄付だけを取り込む", async () => {
    const at = "2015-12-15T00:00:00Z";
    await run([
      row("a", at),
      row("debit", at, { type: "DEBIT" }),
      row("expense", at, { kind: "EXPENSE" }),
      row("other", at, { host_slug: "nixos_org" }),
      row("refund", at, { isRefund: "true" }),
    ]);
    expect(donations().map(({ id }) => id)).toEqual(["a"]);
  });

  it("ドル以外の金額は、その月の1日のレートでドルに直す", async () => {
    const euro = { amount: "10.0", currency: "EUR" };
    const rows = [row("a", "2015-12-15T00:00:00Z", euro), row("b", "2016-01-15T00:00:00Z")];
    const requests = await run(rows, { rates: { EUR: 1.12 } });
    expect(donations().map((one) => one.amount_cents)).toEqual([1120, 2000]);
    expect(requests.map(({ variables }) => variables.requests)).toEqual([
      [{ fromCurrency: "EUR", toCurrency: "USD", date: "2015-12-01T00:00:00.000Z" }],
      [],
    ]);
  });

  it("件数が1%を超えて足りない月と、取得したときに終わっていない月は、取得のコマンドに読ませる", async () => {
    const online = [
      donation("a", "2015-12-15T00:00:00Z"),
      donation("b", "2016-01-15T00:00:00Z"),
      donation("c", "2016-01-16T00:00:00Z"),
      donation("d", "2016-02-01T00:00:00Z"),
    ];
    const rows = online.map(({ group, createdAt }) => row(group, createdAt));
    await run(
      rows.filter(({ group }) => group !== "c"),
      { online },
    );
    expect(missing()).toEqual(["2016-01", "2016-02"]);
    expect(messages()).toContain("CSVの寄付が足りないため、飛ばした月: 2016-01");

    const { fetch, requests } = fakeOpenCollective({ donations: online });
    await crawlOpenCollective({
      db,
      client: createClient({ requestsPerSecond: 1e6, fetch }),
      period: { all: false, from: "2015-12", to: "2016-02" },
      now: () => new Date("2016-03-05T00:00:00Z"),
    });
    expect(requests.filter(({ name }) => name === "Donations")).toHaveLength(2);
    expect(donations().map(({ id }) => id)).toEqual(["a", "b", "c", "d"]);
    expect(missing()).toEqual([]);
  });

  it.each([
    ["すべての寄付先", undefined],
    ["名前を書いた寄付先", target({ openCollective: ["hono"] })],
  ])("CSVより後に取得した%sの寄付を、古い値で上書きしない", async (_scope, scope) => {
    const at = "2015-12-15T00:00:00Z";
    const { fetch } = fakeOpenCollective({
      donations: [donation("a", at, { isRefunded: true })],
      recipients: [recipient("hono", [])],
    });
    await crawlOpenCollective({
      db,
      client: createClient({ requestsPerSecond: 1e6, fetch }),
      period: { all: false, from: "2015-12", to: "2015-12" },
      target: scope,
      now: () => new Date("2016-03-05T00:00:00Z"),
    });
    await run([row("a", at)]);
    expect(donations().map(({ refunded }) => refunded)).toEqual([1]);
  });

  it("アカウントの一覧にない人は、取得で本来のIDが分かったら、同じ人にまとめる", async () => {
    await run([
      row("a", "2015-12-15T00:00:00Z", { opposite_slug: "incognito-frank" }),
      row("b", "2015-12-16T00:00:00Z", { opposite_slug: "gone" }),
    ]);
    const fromAccount = {
      id: "frank-id",
      slug: "incognito-frank",
      isIncognito: false,
      isGuest: false,
      socialLinks: [],
    };
    const { fetch } = fakeOpenCollective({
      donations: [donation("c", "2016-02-15T00:00:00Z", { fromAccount })],
    });
    await crawlOpenCollective({
      db,
      client: createClient({ requestsPerSecond: 1e6, fetch }),
      period: { all: false, from: "2016-02", to: "2016-02" },
      now: () => new Date("2016-03-05T00:00:00Z"),
    });
    expect(donations().map(({ donor_id }) => donor_id)).toEqual(["frank-id", "gone", "frank-id"]);
    expect(db.prepare("SELECT id, incognito FROM donors ORDER BY id").all()).toEqual([
      { id: "frank-id", incognito: 0 },
      { id: "gone", incognito: 0 },
    ]);
  });

  it("途中で止まったら、確かめていない月を、取得の終わっていない期間に残す", async () => {
    const rows = [
      row("a", "2015-12-15T00:00:00Z"),
      // レートのない通貨の寄付がある月で止まる。
      row("b", "2016-01-15T00:00:00Z", { currency: "EUR" }),
    ];
    await expect(run(rows, { rates: {} })).rejects.toThrow("レートがありません");
    expect(donationCoverage(db, null).all?.to).toBe("2016-01");
    expect(missing()).toEqual(["2016-01", "2016-02"]);
  });
});
