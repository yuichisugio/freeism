/** @see ./advisories.ts */
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createClient } from "../common/client.ts";
import { openDatabase } from "../common/database.ts";
import { stopAfter } from "../common/testing.ts";
import { roundCoverage } from "../common/units.ts";
import { crawlAdvisories } from "./advisories.ts";
import { advisory, fakeAdvisories, type FakeAdvisory } from "./testing.ts";

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

const open = () => openDatabase(":memory:", new URL("./schema.sql", import.meta.url));

/** 偽のGitHubから報告を読み、受けたURLを返す。 */
async function crawl(
  db: DatabaseSync,
  advisories: FakeAdvisory[],
  {
    now = "2026-12-05T00:00:00.000Z",
    limit = Infinity,
    refreshBefore = undefined as string | undefined,
  } = {},
) {
  const { fetch, urls } = fakeAdvisories(advisories);
  const client = createClient({ requestsPerSecond: 1e6, fetch, sleep: async () => {} });
  try {
    await crawlAdvisories({
      db,
      client: stopAfter(client, limit),
      refreshBefore,
      now: () => new Date(now),
    });
  } catch (error) {
    if ((error as Error).message !== "中断") throw error;
  }
  return urls;
}

const rows = (db: DatabaseSync, table: string) => db.prepare(`SELECT * FROM ${table}`).all();
const missing = (db: DatabaseSync, month: string) => roundCoverage(db).missing(month, month);

describe("脆弱性の報告の取得", () => {
  it("使う項目だけを保存する", async () => {
    const db = open();
    await crawl(db, [advisory("GHSA-1", { credits: [["alice", "reporter"]] })]);
    expect(rows(db, "advisories")).toEqual([
      {
        id: "GHSA-1",
        repository_name: "honojs/hono",
        published_at: "2026-11-03T00:00:00Z",
        withdrawn_at: null,
      },
    ]);
    const [alice] = rows(db, "users");
    expect(alice).toMatchObject({ login: "alice", type: "User" });
    expect(rows(db, "advisory_credits")).toEqual([
      { advisory_id: "GHSA-1", user_id: alice!.id, role: "reporter" },
    ]);
  });

  it("削除されたアカウントを除いて保存する", async () => {
    const db = open();
    const credits: FakeAdvisory["credits"] = [
      [null, "reporter"],
      ["bob", "finder"],
    ];
    await crawl(db, [advisory("GHSA-1", { credits })]);
    expect(rows(db, "advisory_credits").map(({ role }) => role)).toEqual(["finder"]);
    expect(missing(db, "2026-11")).toEqual([]);
  });

  it("続きのページを、最後まで読む", async () => {
    const db = open();
    const advisories = Array.from({ length: 250 }, (_, index) => advisory(`GHSA-${index}`));
    expect(await crawl(db, advisories)).toHaveLength(3);
    expect(rows(db, "advisories")).toHaveLength(250);
    expect(missing(db, "2026-11")).toEqual([]);
  });

  it("途中で止めたら、足りているとみなさず、最初から読み直す", async () => {
    const db = open();
    const advisories = Array.from({ length: 250 }, (_, index) => advisory(`GHSA-${index}`));
    await crawl(db, advisories, { limit: 2 });
    expect(missing(db, "2026-11")).toEqual(["2026-11"]);
    expect(await crawl(db, advisories)).toHaveLength(3);
    expect(rows(db, "advisories")).toHaveLength(250);
  });

  it("読み直しでは、今月に読み終えていても、もう一度読む", async () => {
    const db = open();
    await crawl(db, [advisory("GHSA-1")]);
    const options = {
      now: "2026-12-20T00:00:00.000Z",
      refreshBefore: "2026-12-15T00:00:00.000Z",
    };
    expect(await crawl(db, [advisory("GHSA-1"), advisory("GHSA-2")], options)).toHaveLength(1);
    expect(rows(db, "advisories")).toHaveLength(2);
    expect(await crawl(db, [], options)).toEqual([]);
  });

  it("今月に読み終えていれば読まず、次の月は、取り下げと名前の変更を反映する", async () => {
    const db = open();
    await crawl(db, [
      advisory("GHSA-1", {
        credits: [
          ["alice", "reporter"],
          ["bob", "finder"],
        ],
      }),
      advisory("GHSA-2"),
    ]);
    expect(await crawl(db, [])).toEqual([]);

    const changed = [
      advisory("GHSA-1", { credits: [["alice", "analyst"]] }),
      advisory("GHSA-2", { withdrawn_at: "2026-12-20T00:00:00Z" }),
    ];
    await crawl(db, changed, { now: "2027-01-05T00:00:00.000Z" });
    expect(rows(db, "advisory_credits").map(({ role }) => role)).toEqual(["analyst"]);
    expect(rows(db, "advisories").map((row) => row.withdrawn_at)).toEqual([
      null,
      "2026-12-20T00:00:00Z",
    ]);
    expect(missing(db, "2026-12")).toEqual([]);
  });

  it.each([
    [
      "リポジトリの報告のURLを先に使う",
      {
        repository_advisory_url:
          "https://api.github.com/repos/honojs/node-server/security-advisories/GHSA-1",
      },
      "honojs/node-server",
    ],
    ["末尾の.gitを除く", { source_code_location: "https://github.com/a/b.git" }, "a/b"],
    [
      "下のページのURLも使う",
      { source_code_location: "https://github.com/a/b/tree/main/c" },
      "a/b",
    ],
    ["GitHubでなければ空にする", { source_code_location: "https://gitlab.com/a/b" }, null],
    ["URLがなければ空にする", { source_code_location: null }, null],
  ])("対象のリポジトリ：%s", async (_case, changes, expected) => {
    const db = open();
    await crawl(db, [advisory("GHSA-1", changes)]);
    expect(rows(db, "advisories")[0]!.repository_name).toBe(expected);
  });
});
