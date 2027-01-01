/** @see ./crawl.ts */
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createClient } from "../common/client.ts";
import { openDatabase } from "../common/database.ts";
import type { Period } from "../common/period.ts";
import { stopAfter, target } from "../common/testing.ts";
import { clientOptions, type Donation } from "./api.ts";
import { crawlOpenCollective } from "./crawl.ts";
import { adminCoverage, donationCoverage } from "./source.ts";
import { donation, fakeOpenCollective, recipient } from "./testing.ts";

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

type Data = Parameters<typeof fakeOpenCollective>[0];

/** 偽のOpen Collectiveを読み、受けた問い合わせを返す。 */
async function crawlAll(
  db: DatabaseSync,
  data: Data,
  {
    period = month("2026-11"),
    limit = Infinity,
    names = [],
    now = "2026-12-05T00:00:00Z",
    refreshBefore,
  }: {
    period?: Period;
    limit?: number;
    names?: string[];
    now?: string;
    refreshBefore?: string;
  } = {},
) {
  const { fetch, requests } = fakeOpenCollective(data);
  const client = createClient({ requestsPerSecond: 1e6, fetch, sleep: async () => {} });
  try {
    await crawlOpenCollective({
      db,
      client: stopAfter(client, limit),
      period,
      target: names.length > 0 ? target({ openCollective: names }) : undefined,
      refreshBefore,
      now: () => new Date(now),
    });
  } catch (error) {
    if ((error as Error).message !== "中断") throw error;
  }
  return requests;
}

/** 寄付だけを読み、寄付の問い合わせの変数を返す。 */
const crawl = async (
  db: DatabaseSync,
  donations: Donation[],
  options?: Parameters<typeof crawlAll>[2],
) => variablesOf(await crawlAll(db, { donations }, options), "Donations");

/** 名前の問い合わせの変数を返す。 */
const variablesOf = (requests: Awaited<ReturnType<typeof crawlAll>>, name: string) =>
  requests.filter((request) => request.name === name).map(({ variables }) => variables as any);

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
        host: "opensource",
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
    expect(donationCoverage(db, null).missing("2026-10", "2026-12")).toEqual([
      "2026-10",
      "2026-12",
    ]);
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
    await crawl(db, donations, { period, limit: 3 });
    expect(donationCoverage(db, null).missing("2026-09", "2026-11")).toHaveLength(1);
    expect(await crawl(db, donations, { period })).toHaveLength(1);
    expect(idsOf(db)).toEqual(["09", "10", "11"]);
  });

  it("読み直しでは、指定した月の寄付と、今の管理者だけを読む", async () => {
    const db = open();
    const donations = (isRefunded: boolean) => [
      donation("a", "2026-10-03T00:00:00Z", { isRefunded }),
      donation("b", "2026-11-03T00:00:00Z", { isRefunded }),
    ];
    await crawlAll(db, { donations: donations(false) }, { period: month("2026-10", "2026-11") });
    const options = { now: "2026-12-20T00:00:00Z", refreshBefore: "2026-12-15T00:00:00.000Z" };
    const requests = await crawlAll(db, { donations: donations(true) }, options);
    expect(requests.map(({ name }) => name)).toEqual(["Recipients", "Donations"]);
    const refunded = db.prepare("SELECT refunded FROM donations ORDER BY id").all();
    expect(refunded.map((row) => row.refunded)).toEqual([0, 1]);
    expect(await crawlAll(db, { donations: donations(true) }, options)).toEqual([]);
  });

  it("全期間は、最初の寄付がある月から、終わった最後の月まで読む", async () => {
    const db = open();
    const requests = await crawl(db, [], { period: { all: true } });
    expect(requests).toHaveLength(11 * 12);
    const dates = requests.map(({ dateFrom }) => dateFrom.slice(0, 7)).toSorted();
    expect([dates[0], dates.at(-1)]).toEqual(["2015-12", "2026-11"]);
    expect(donationCoverage(db, null).all).toEqual({ from: "2015-12", to: "2026-11" });
  });
});

describe("寄付先を指定した取得", () => {
  const nixos = recipient("nixos", [], { host: { slug: "nixos_org" } });
  const toNixos = (id: string, createdAt: string, cents: number, currency = "EUR") =>
    donation(id, createdAt, {
      host: { slug: "nixos_org" },
      amountInHostCurrency: { valueInCents: cents, currency },
      toAccount: { id: "nixos-id", slug: "nixos", repositoryUrl: null },
    });

  it("預かり先を問わず、名前を書いた寄付先への寄付だけを読む", async () => {
    const db = open();
    const donations = [
      donation("hono", "2026-11-03T00:00:00Z"),
      toNixos("nixos", "2026-11-04T00:00:00Z", 100, "USD"),
    ];
    const requests = await crawlAll(db, { donations, recipients: [nixos] }, { names: ["NixOS"] });
    expect(idsOf(db)).toEqual(["nixos"]);
    expect(variablesOf(requests, "Donations")).toMatchObject([{ account: [{ slug: "nixos" }] }]);
    expect(db.prepare("SELECT host FROM donations").get()).toEqual({ host: "nixos_org" });
  });

  it("ドル以外の金額は、その月の1日のレートでドルに直す", async () => {
    const db = open();
    const donations = [
      toNixos("euro-1", "2026-11-03T00:00:00Z", 1000),
      toNixos("euro-2", "2026-11-04T00:00:00Z", 333),
      toNixos("dollar", "2026-11-05T00:00:00Z", 500, "USD"),
    ];
    const data = { donations, recipients: [nixos], rates: { EUR: 1.12 } };
    const requests = await crawlAll(db, data, { names: ["nixos"] });
    expect(variablesOf(requests, "Rates")).toEqual([
      {
        requests: [{ fromCurrency: "EUR", toCurrency: "USD", date: "2026-11-01T00:00:00.000Z" }],
      },
    ]);
    const cents = db.prepare("SELECT amount_cents AS cents FROM donations ORDER BY created_at");
    expect(cents.all().map((row) => row.cents)).toEqual([1120, 373, 500]);
  });

  it("レートが分からない通貨があれば、その月を保存せずに止まる", async () => {
    const db = open();
    const donations = [toNixos("yen", "2026-11-03T00:00:00Z", 1000, "JPY")];
    const crawling = crawlAll(db, { donations, recipients: [nixos] }, { names: ["nixos"] });
    await expect(crawling).rejects.toThrow("JPY");
    expect(idsOf(db)).toEqual([]);
    const missing = donationCoverage(db, target({ openCollective: ["nixos"] })).missing;
    expect(missing("2026-11", "2026-11")).toEqual(["2026-11"]);
  });

  it("ない名前があれば、寄付を読む前に、名前を表示して止まる", async () => {
    const db = open();
    const { fetch, requests } = fakeOpenCollective({ recipients: [nixos] });
    const crawling = crawlOpenCollective({
      db,
      client: createClient({ requestsPerSecond: 1e6, fetch, sleep: async () => {} }),
      period: month("2026-11"),
      target: target({ openCollective: ["nixos", "nixoss"] }),
    });
    await expect(crawling).rejects.toThrow("nixoss");
    expect(requests.map(({ name }) => name)).toEqual(["Recipient", "Recipient"]);
  });

  it("取得が終わった期間は、寄付先ごとに分け、全体の月とも分ける", async () => {
    const db = open();
    const data = { recipients: [nixos, recipient("babel", [])] };
    const nixosOnly = target({ openCollective: ["nixos"] });
    const both = target({ openCollective: ["nixos", "babel"] });

    await crawlAll(db, data, { period: month("2026-10", "2026-11"), names: ["nixos"] });
    expect(donationCoverage(db, nixosOnly).missing("2026-10", "2026-11")).toEqual([]);
    expect(donationCoverage(db, both).missing("2026-10", "2026-11")).toEqual([
      "2026-10",
      "2026-11",
    ]);
    expect(donationCoverage(db, null).missing("2026-11", "2026-11")).toEqual(["2026-11"]);
    expect(donationCoverage(db, both).all).toBeUndefined();

    await crawlAll(db, data, { period: month("2026-11"), names: ["babel"] });
    expect(donationCoverage(db, both).missing("2026-10", "2026-11")).toEqual(["2026-10"]);

    const repeated = await crawlAll(db, data, { period: month("2026-11"), names: ["nixos"] });
    expect(repeated).toEqual([]);
  });
});

describe("管理者の取得", () => {
  const adminsOf = (db: DatabaseSync) =>
    db
      .prepare(
        `SELECT recipients.slug AS recipient, admins.slug, github_username AS github, host, since,
           substr(admins.fetched_at, 1, 7) AS confirmed
         FROM admins JOIN recipients ON recipients.id = recipient_id
         ORDER BY recipient, admins.slug`,
      )
      .all()
      .map((row) => Object.values(row));
  const since = "2023-03-27T15:00:00.000Z";
  const saved = "2023-03-27T15:00:00Z";

  it("使う項目だけを、寄付先ごとに保存する", async () => {
    const db = open();
    const nixos = recipient("nixos", [["grace", since]], {
      host: { slug: "nixos_org" },
      repositoryUrl: "https://github.com/NixOS",
    });
    nixos.members.nodes[0]!.account.socialLinks = [
      { type: "GITHUB", url: "https://github.com/grace-gh" },
    ];
    await crawlAll(db, { recipients: [nixos] }, { names: ["nixos"] });
    expect(adminsOf(db)).toEqual([["nixos", "grace", "grace-gh", "nixos_org", saved, "2026-12"]]);
    expect(db.prepare("SELECT * FROM recipients").all()).toEqual([
      { id: "nixos-id", slug: "nixos", repository_url: "https://github.com/NixOS" },
    ]);
  });

  it("名前を指定しなければ、opensourceの寄付先を100件ずつ、最後まで読む", async () => {
    const db = open();
    const recipients = Array.from({ length: 101 }, (_, index) =>
      recipient(`oss-${index}`, [["grace", since]]),
    );
    const other = recipient("nixos", [["heidi", since]], { host: { slug: "nixos_org" } });
    const requests = await crawlAll(db, { recipients: [...recipients, other] });
    expect(variablesOf(requests, "Recipients").map(({ offset }) => offset)).toEqual([0, 100]);
    expect(adminsOf(db)).toHaveLength(101);
  });

  it("同じ月には読み直さず、次の月に読み直して、前の月までを終わったとみなす", async () => {
    const db = open();
    const data = { recipients: [recipient("babel", [["grace", since]])] };
    const babel = target({ openCollective: ["babel"] });
    const namesOf = async (now: string) =>
      (await crawlAll(db, data, { names: ["babel"], now })).map(({ name }) => name);

    expect(await namesOf("2026-12-05T00:00:00Z")).toEqual(["Recipient", "Donations"]);
    expect(await namesOf("2026-12-31T00:00:00Z")).toEqual([]);
    expect(adminCoverage(db, babel).missing("2026-11", "2026-12")).toEqual(["2026-12"]);
    expect(await namesOf("2027-01-01T00:00:00Z")).toEqual(["Recipient"]);
    expect(adminCoverage(db, babel).missing("2026-11", "2026-12")).toEqual([]);
    expect(adminCoverage(db, null).missing("2026-11", "2026-11")).toEqual(["2026-11"]);
  });

  it("読み直していなくなった人を、最後に確かめた月とともに残す", async () => {
    const db = open();
    const before = [
      recipient("babel", [
        ["grace", since],
        ["heidi", since],
      ]),
    ];
    await crawlAll(db, { recipients: before }, { names: ["babel"] });
    const after = [recipient("babel", [["heidi", "2026-12-20T00:00:00.000Z"]])];
    await crawlAll(db, { recipients: after }, { names: ["babel"], now: "2027-01-05T00:00:00Z" });
    // 一度やめて戻った人は、始めの日を残す。
    expect(adminsOf(db)).toEqual([
      ["babel", "grace", null, "opensource", saved, "2026-12"],
      ["babel", "heidi", null, "opensource", saved, "2027-01"],
    ]);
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
