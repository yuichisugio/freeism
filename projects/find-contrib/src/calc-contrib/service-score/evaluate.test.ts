/** @see ./evaluate.ts */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { openDatabase, upsert } from "../../infra/common/database.ts";
import { servicesCsv } from "./csv.ts";
import { evaluateServices } from "./evaluate.ts";
import { parseLines, parsePublishedUsers, readLists } from "./lists.ts";

const directory = mkdtempSync(join(tmpdir(), "find-contrib-service-"));
const database = join(directory, "service-ranking.db");
afterAll(() => rmSync(directory, { recursive: true }));

const db = openDatabase(
  database,
  new URL("../../infra/service-ranking/schema.sql", import.meta.url),
);
for (const [month, domain, radar, crux] of [
  ["2026-11", "signal.org", 1000, 100_000],
  ["2026-11", "example.com", 5000, 5000],
  ["2026-11", "unknown.net", 500_000, null],
  ["2026-11", "app.net", 500_000, null],
  ["2026-10", "old.com", 200, 1000],
] as const) {
  upsert(db, "domains", { month, domain, radar, crux, is_suffix: 0, owner: null });
}
db.close();

const publishedUsers = new Map([
  [
    "signal.org",
    { name: "Signal", users: 100_000_000, type: "月間", source: "https://example.com/a,b" },
  ],
  ["app.net", { name: "App", users: 10_000_000, type: "月間", source: "https://example.com" }],
]);
const services = evaluateServices({
  database,
  month: "2026-11",
  lists: { infraDomains: new Set(), aliases: new Map(), publishedUsers },
});

describe("evaluateServices", () => {
  it("公表された数があればその数、なければ推定から、点を付ける", () => {
    expect(services).toMatchObject([
      { domain: "signal.org", users: 100_000_000, usersBasis: "published", points: 90.909091 },
      // 30億 × 2^-0.8
      { domain: "example.com", users: 1_723_047_532, usersBasis: "estimated", points: 99.422982 },
      { domain: "app.net", usersBasis: "published", basis: "radar", points: 50 },
      { domain: "unknown.net", usersBasis: "estimated", basis: "radar" },
    ]);
  });

  it("Radarだけを根拠とし、公表された数もない行は、推定の数を残して0点にする", () => {
    expect(services[3]!.users).toBeGreaterThan(0);
    expect(services[3]!.points).toBe(0);
  });
});

describe("servicesCsv", () => {
  it("仕様の列の順に、順位の順で出す", () => {
    const [header, signal, example, , unknown] = [...servicesCsv(services)];
    expect(header).toBe(
      "rank_from,rank_to,domain,name,points,users,users_basis,basis,radar,crux,is_raised,other_domains,users_type,users_source\n",
    );
    expect(signal).toBe(
      '1,1,signal.org,Signal,90.9,100000000,published,both,1000,100000,true,,月間,"https://example.com/a,b"\n',
    );
    expect(example).toBe("2,2,example.com,,99.4,1723047532,estimated,both,5000,5000,false,,,\n");
    expect(unknown).toMatch(/^3,4,unknown\.net,,0\.0,\d+,estimated,radar,500000,,false,,,\n$/);
  });
});

describe("readLists", () => {
  it("手作業の3つの表を読む", async () => {
    const lists = await readLists();
    expect(lists.infraDomains).toContain("2mdn.net");
    expect(lists.aliases.get("twitter.com")).toBe("x.com");
    expect(lists.publishedUsers.get("facebook.com")).toMatchObject({
      name: "Facebook",
      users: expect.any(Number),
    });
  });
});

describe("parsePublishedUsers", () => {
  const row = { domain: "a.com", name: "A", users: "180", type: "月間", source: "https://a.com" };

  it.each([
    ["数に区切りのカンマがあり、列がずれた行", [{ ...row, type: "000", source: "000" }]],
    ["数ではない利用者数", [{ ...row, users: "1億" }]],
    ["同じドメインの2つの行", [row, row]],
  ])("%sがあれば、ドメインを示すエラーを投げる", (_, rows) => {
    expect(() => parsePublishedUsers(rows)).toThrow("a.com");
  });
});

describe("parseLines", () => {
  it("「#」から後ろの注釈と、空の行を除く", () => {
    expect(parseLines("# 説明\n\na.com # 理由\nb.com c.com\n")).toEqual(["a.com", "b.com c.com"]);
  });
});
