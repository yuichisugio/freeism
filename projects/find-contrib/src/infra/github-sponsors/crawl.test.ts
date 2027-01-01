/** @see ./crawl.ts */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createClient } from "../common/client.ts";
import { openDatabase } from "../common/database.ts";
import { stopAfter, target } from "../common/testing.ts";
import { crawlSponsors } from "./crawl.ts";
import { type FakeGithub, fakeSponsors, sponsorship, sponsorsLink } from "./testing.ts";

const NOW = new Date("2026-12-05T00:00:00.000Z");
const hono = target({ repositories: ["honojs/hono"] });

let directory: string;
let db: DatabaseSync;
let log: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "find-contrib-"));
  db = openDatabase(
    join(directory, "github-sponsors.db"),
    new URL("./schema.sql", import.meta.url),
  );
  log = vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  db.close();
  rmSync(directory, { recursive: true });
  vi.restoreAllMocks();
});

// --------------------------------------------------
// 実行と、保存した内容
// --------------------------------------------------

/** 偽のGitHubから取得し、送った問い合わせの名前を返す。 */
async function crawl(
  data: FakeGithub,
  {
    limit = Infinity,
    now = NOW,
    ...options
  }: Omit<Partial<Parameters<typeof crawlSponsors>[0]>, "now"> & {
    limit?: number;
    now?: Date;
  } = {},
) {
  const { fetch, requests } = fakeSponsors(data);
  const client = createClient({ requestsPerSecond: 1e6, fetch });
  await crawlSponsors({ db, client: stopAfter(client, limit), now: () => now, ...options });
  return requests.map(({ name }) => name);
}

/** 保存した支援を、「支援先 支援者 月」で返す。 */
const saved = () =>
  db
    .prepare(
      `SELECT m.login || ' ' || s.login || ' ' || month AS line FROM sponsorships
         JOIN accounts m ON m.id = sponsored_id
         JOIN accounts s ON s.id = sponsor_id
       ORDER BY line`,
    )
    .all()
    .map(({ line }) => line as string);

const maintainers = () =>
  db
    .prepare(
      `SELECT repository || ' ' || login AS line FROM repository_maintainers
         JOIN accounts ON accounts.id = sponsored_id ORDER BY line`,
    )
    .all()
    .map(({ line }) => line as string);

// --------------------------------------------------
// 対象の指定
// --------------------------------------------------

describe("対象の支援先の取得", () => {
  it("所有者と、リポジトリが載せているGitHub Sponsorsの支援先を読む", async () => {
    await crawl(
      {
        repositories: {
          "honojs/hono": [
            sponsorsLink("yusukebe"),
            { platform: "GITHUB", url: "https://github.com/sponsors/usualoma" },
            { platform: "OPEN_COLLECTIVE", url: "https://opencollective.com/hono" },
          ],
        },
        accounts: {
          honojs: { listed: false, type: "Organization" },
          yusukebe: { sponsorships: [sponsorship("alice", "2026-12-01T00:00:00Z")] },
          usualoma: { sponsorships: [sponsorship("bob", "2026-12-01T00:00:00Z")] },
        },
      },
      { target: hono },
    );

    expect(maintainers()).toEqual(["honojs/hono usualoma", "honojs/hono yusukebe"]);
    expect(saved()).toEqual(["usualoma bob 2026-12", "yusukebe alice 2026-12"]);
  });

  it("続いている支援は確かめた月まで、終わった支援と1回だけの支援は、始めた月と金額を選んだ月だけを入れる", async () => {
    await crawl(
      {
        repositories: { "honojs/hono": [] },
        accounts: {
          honojs: {
            sponsorships: [
              sponsorship("monthly", "2026-10-31T23:59:59Z"),
              sponsorship("ended", "2026-10-01T00:00:00Z", { isActive: false }),
              sponsorship("once", "2026-10-01T00:00:00Z", { isOneTimePayment: true }),
              sponsorship("changed", "2026-07-01T00:00:00Z", {
                isActive: false,
                tierSelectedAt: "2026-09-01T00:00:00Z",
              }),
              sponsorship("again", "2026-07-01T00:00:00Z", {
                isOneTimePayment: true,
                tierSelectedAt: "2026-09-01T00:00:00Z",
              }),
              sponsorship(null, "2026-10-01T00:00:00Z"),
            ],
          },
        },
      },
      { target: hono },
    );

    expect(saved()).toEqual([
      "honojs again 2026-07",
      "honojs again 2026-09",
      "honojs changed 2026-07",
      "honojs changed 2026-09",
      "honojs ended 2026-10",
      "honojs monthly 2026-10",
      "honojs monthly 2026-11",
      "honojs monthly 2026-12",
      "honojs once 2026-10",
    ]);
  });

  it("今月に読んだものは読まず、次の月の読み直しでは、前に入れた月を消さない", async () => {
    const data: FakeGithub = {
      repositories: { "honojs/hono": [] },
      accounts: { honojs: { sponsorships: [sponsorship("alice", "2026-11-01T00:00:00Z")] } },
    };
    await crawl(data, { target: hono });
    expect(await crawl(data, { target: hono })).toEqual([]);

    data.accounts!.honojs!.sponsorships![0]!.isActive = false;
    await crawl(data, { target: hono, now: new Date("2027-01-05T00:00:00Z") });
    expect(saved()).toEqual(["honojs alice 2026-11", "honojs alice 2026-12"]);
  });

  it("--refreshの日時より前に読んだものを読み直す", async () => {
    const data = { repositories: { "honojs/hono": [] }, accounts: { honojs: {} } };
    await crawl(data, { target: hono });
    const requests = await crawl(data, {
      target: hono,
      refreshBefore: "2026-12-05T00:00:00.001Z",
    });
    expect(requests).toContain("Sponsorships");
  });

  it("100件を超える支援は、続きも読む", async () => {
    const sponsorships = Array.from({ length: 150 }, (_, index) =>
      sponsorship(`user${index}`, "2026-12-01T00:00:00Z"),
    );
    await crawl(
      { repositories: { "honojs/hono": [] }, accounts: { honojs: { sponsorships } } },
      { target: hono },
    );
    expect(saved()).toHaveLength(150);
  });

  it("支援先が1つもなければ、その旨を表示して終わる", async () => {
    await crawl(
      { repositories: { "honojs/hono": [] }, accounts: { honojs: { listed: false } } },
      { target: hono },
    );
    expect(saved()).toEqual([]);
    expect(log).toHaveBeenCalledWith("対象のOSSの支援先が、見つかりませんでした。");
  });

  it("見られないリポジトリは、名前を表示して、ほかを読む", async () => {
    await crawl(
      { repositories: { "honojs/hono": [] }, accounts: { honojs: {} } },
      { target: target({ repositories: ["honojs/nothing", "honojs/hono"] }) },
    );
    expect(maintainers()).toEqual(["honojs/hono honojs"]);
    expect(log).toHaveBeenCalledWith("見られないリポジトリがあります: honojs/nothing");
  });
});

// --------------------------------------------------
// 全体
// --------------------------------------------------

describe("全体の取得", () => {
  const many = Array.from({ length: 120 }, (_, index) =>
    sponsorship(`user${index}`, "2026-12-01T00:00:00Z"),
  );
  const data: FakeGithub = {
    listSize: 2,
    accounts: {
      alpha: { sponsorships: [sponsorship("alice", "2026-12-01T00:00:00Z")] },
      beta: {},
      gamma: { type: "Organization", sponsorships: many },
      hidden: { listed: false },
    },
  };
  const round = () => db.prepare("SELECT id, finished_at FROM rounds ORDER BY id").all();

  it("一覧と一緒に支援を読み、1ページに収まらない支援先だけを読み直す", async () => {
    const requests = await crawl(data);

    expect(requests.toSorted()).toEqual([
      "Sponsorables",
      "Sponsorables",
      "Sponsorships",
      "Sponsorships",
    ]);
    expect(saved()).toHaveLength(121);
    expect(db.prepare("SELECT COUNT(*) AS n FROM units WHERE kind = 'sponsorable'").get()!.n).toBe(
      3,
    );
    expect(round()).toEqual([{ id: 1, finished_at: NOW.toISOString() }]);
  });

  it("途中で止めても、続きから読み、同じ月は読み直さない", async () => {
    await expect(crawl(data, { limit: 1 })).rejects.toThrow("中断");
    expect(round()).toEqual([{ id: 1, finished_at: null }]);

    const requests = await crawl(data);
    expect(requests.filter((name) => name === "Sponsorables")).toHaveLength(1);
    expect(saved()).toHaveLength(121);
    expect(await crawl(data)).toEqual([]);
  });

  it("次の月には、新しい回で読み直す", async () => {
    await crawl(data);
    const requests = await crawl(data, { now: new Date("2027-01-05T00:00:00Z") });
    expect(requests).toHaveLength(4);
    expect(round()).toHaveLength(2);
    expect(saved()).toContain("alpha alice 2027-01");
  });

  it("対象を指定して先に読んだ支援先があっても、回は一覧から読む", async () => {
    await crawl(
      { repositories: { "honojs/hono": [] }, accounts: { honojs: {} } },
      { target: hono },
    );
    await crawl(data);
    expect(saved()).toHaveLength(121);
  });
});
