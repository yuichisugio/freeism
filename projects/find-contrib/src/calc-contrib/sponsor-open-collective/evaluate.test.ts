/** @see ./evaluate.ts */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { openDatabase, upsert } from "../../infra/common/database.ts";
import type { Period } from "../../infra/common/period.ts";
import { target } from "../../infra/common/testing.ts";
import type { Donation } from "../../infra/open-collective/api.ts";
import { saveDonations } from "../../infra/open-collective/store.ts";
import { donation } from "../../infra/open-collective/testing.ts";
import { evaluateSponsorships } from "./evaluate.ts";

const FETCHED_AT = "2026-12-02T00:00:00.000Z";
const AT = "2026-11-03T01:00:00.000Z";
const month = (from: string, to = from): Period => ({ all: false, from, to });

let directory: string;
let database: string;
let db: DatabaseSync;
let log: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "find-contrib-"));
  database = join(directory, "open-collective.db");
  db = openDatabase(database, new URL("../../infra/open-collective/schema.sql", import.meta.url));
  log = vi.spyOn(console, "log").mockImplementation(() => {});
  for (const name of ["2026-10", "2026-11"]) {
    upsert(db, "units", { kind: "month", name, status: "done", fetched_at: FETCHED_AT });
  }
});
afterEach(() => {
  db.close();
  rmSync(directory, { recursive: true });
  vi.restoreAllMocks();
});

// --------------------------------------------------
// データと実行
// --------------------------------------------------

let nextId = 1;
/** 寄付を1件保存する。 */
const add = (createdAt = AT, changes: Parameters<typeof donation>[2] = {}) =>
  saveDonations(db, [donation(String(nextId++), createdAt, changes)], FETCHED_AT);

const from = (slug: string, changes: Partial<Donation["fromAccount"]> = {}) => ({
  fromAccount: { id: `${slug}-id`, slug, isIncognito: false, socialLinks: [], ...changes },
});
const to = (slug: string, repositoryUrl: string | null) => ({
  toAccount: { id: `${slug}-id`, slug, repositoryUrl },
});

const evaluate = (changes: Partial<Parameters<typeof evaluateSponsorships>[0]> = {}) =>
  evaluateSponsorships({ database, period: month("2026-11"), target: null, ...changes });

const slugsOf = ({ contributions }: ReturnType<typeof evaluate>) =>
  contributions.map(({ url }) => url.split("/").at(-1));

// --------------------------------------------------
// 点
// --------------------------------------------------

describe("寄付の評価", () => {
  it("同じ人から同じ寄付先への、1か月の合計20ドルを50点とする", () => {
    const github = { type: "GITHUB", url: "https://github.com/erin-gh" };
    const erin = from("erin", { socialLinks: [github] });
    add("2026-11-01T00:00:00.000Z", { cents: 500, ...erin });
    add("2026-11-30T23:59:59.999Z", { cents: 1500, ...erin });

    expect(evaluate()).toEqual({
      label: "2026-11",
      contributions: [
        {
          kind: "sponsorship",
          service: "open-collective",
          target: null,
          user: "erin",
          userId: "erin-id",
          userUrl: "https://opencollective.com/erin",
          github: "erin-gh",
          url: "https://opencollective.com/hono",
          date: "2026-11-01T00:00:00Z",
          count: 20,
          max: 100,
          degree: 0.5,
          points: 50,
        },
      ],
    });
  });

  it("月、寄付した人、寄付先のどれかが違えば、別の1件にする", () => {
    add("2026-10-31T23:59:59.999Z");
    add(AT);
    add(AT, from("frank"));
    add(AT, to("bun", null));
    const { contributions } = evaluate({ period: month("2026-10", "2026-11") });
    expect(contributions.map(({ date, user, url }) => [date.slice(0, 7), user, url])).toEqual([
      ["2026-10", "erin", "https://opencollective.com/hono"],
      ["2026-11", "erin", "https://opencollective.com/bun"],
      ["2026-11", "erin", "https://opencollective.com/hono"],
      ["2026-11", "frank", "https://opencollective.com/hono"],
    ]);
  });

  it("匿名の寄付、登録していない人の寄付、返金された寄付は数えない", () => {
    add(AT, from("incognito-1", { isIncognito: true }));
    add(AT, from("guest-0123abcd", { isGuest: true }));
    add(AT, { isRefunded: true });
    expect(evaluate().contributions).toEqual([]);
  });

  it("取得していない月があれば、その月と取得のコマンドを表示する", () => {
    expect(() => evaluate({ period: month("2026-09", "2026-11"), target: null })).toThrow(
      "データが足りない月があります: 2026-09\n先に取得してください: node src/infra/open-collective/fetch.ts --from 2026-09 --to 2026-11",
    );
  });
});

// --------------------------------------------------
// 対象
// --------------------------------------------------

describe("対象の寄付先", () => {
  it("openCollectiveの名前か、登録されたリポジトリのURLが一致するものだけを数える", () => {
    add(AT, to("by-name", null));
    add(AT, to("by-url", "https://github.com/HonoJS/Hono/"));
    add(AT, to("by-git-url", "http://www.github.com/honojs/hono.git"));
    add(AT, to("by-page-url", "https://github.com/honojs/hono/discussions"));
    add(AT, to("other-repo", "https://github.com/honojs/honox"));
    add(AT, to("other-host", "https://gitlab.com/honojs/hono"));
    add(AT, to("no-url", null));

    const hono = target({ openCollective: ["By-Name"], repositories: ["honojs/hono"] });
    const result = evaluate({ target: hono });
    expect(slugsOf(result).toSorted()).toEqual(["by-git-url", "by-name", "by-page-url", "by-url"]);
    expect(result.contributions[0]!.target).toBe("hono");
    expect(log).not.toHaveBeenCalled();
  });

  it("所有者のURLだけの寄付先は数えず、書き方を案内する", () => {
    add(AT, to("honojs", "https://github.com/honojs"));
    add(AT, to("hono", "https://github.com/honojs"));

    const byRepository = target({ repositories: ["honojs/hono"] });
    expect(evaluate({ target: byRepository }).contributions).toEqual([]);
    expect(log.mock.calls.flat().join("\n")).toContain(
      "openCollectiveに書いてください: hono、honojs",
    );

    log.mockClear();
    const byName = target({ repositories: ["honojs/hono"], openCollective: ["hono", "honojs"] });
    expect(slugsOf(evaluate({ target: byName }))).toEqual(["hono", "honojs"]);
    expect(log).not.toHaveBeenCalled();
  });

  it("寄付が1件もない名前と、寄付先が見つからないことを表示する", () => {
    add(AT);
    const nobody = target({ openCollective: ["honox"] });
    expect(evaluate({ target: nobody }).contributions).toEqual([]);
    const printed = log.mock.calls.flat().join("\n");
    expect(printed).toContain("openCollectiveに、寄付が1件もない名前があります: honox");
    expect(printed).toContain("対象のOSSの寄付先が、見つかりませんでした。");
  });

  it("名前もリポジトリも空なら、データベースがなくても、その旨を表示して0件にする", () => {
    const result = evaluate({ database: join(directory, "none.db"), target: target() });
    expect(result).toEqual({ contributions: [], label: "2026-11" });
    expect(log).toHaveBeenCalledExactlyOnceWith(
      "対象のファイルのopenCollectiveとrepositoriesが空のため、0件になります。",
    );
  });
});
