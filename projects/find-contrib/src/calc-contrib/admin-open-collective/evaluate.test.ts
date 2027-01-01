/** @see ./evaluate.ts */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { openDatabase, upsert } from "../../infra/common/database.ts";
import type { Period } from "../../infra/common/period.ts";
import { target } from "../../infra/common/testing.ts";
import type { Recipient } from "../../infra/open-collective/api.ts";
import { saveRecipient } from "../../infra/open-collective/store.ts";
import { recipient } from "../../infra/open-collective/testing.ts";
import { evaluateAdministrations } from "./evaluate.ts";

const DECEMBER = "2026-12-02T00:00:00.000Z";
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
});
afterEach(() => {
  db.close();
  rmSync(directory, { recursive: true });
  vi.restoreAllMocks();
});

// --------------------------------------------------
// データと実行
// --------------------------------------------------

/** opensourceの寄付先を読み終えたことにする。 */
function readHost(recipients: Recipient[], fetchedAt = DECEMBER) {
  for (const one of recipients) saveRecipient(db, one, fetchedAt);
  upsert(db, "units", {
    kind: "host",
    name: "opensource",
    status: "done",
    fetched_at: fetchedAt,
  });
}

/** 名前を指定して、寄付先を1つ読み終えたことにする。 */
function readNamed(one: Recipient, fetchedAt = DECEMBER) {
  saveRecipient(db, one, fetchedAt);
  upsert(db, "units", {
    kind: "recipient",
    name: one.slug,
    status: "done",
    fetched_at: fetchedAt,
  });
}

const evaluate = (changes: Partial<Parameters<typeof evaluateAdministrations>[0]> = {}) =>
  evaluateAdministrations({ database, period: month("2026-11"), target: null, ...changes });

/** 月、人、寄付先の組を、並べて返す。 */
const summaryOf = ({ contributions }: ReturnType<typeof evaluate>) =>
  contributions
    .map(({ date, user, url }) => [date.slice(0, 7), user, url.split("/").at(-1)].join(" "))
    .toSorted();

// --------------------------------------------------
// 点
// --------------------------------------------------

describe("管理者の評価", () => {
  it("1人、1つの寄付先、1か月を1件とし、30点とする", () => {
    const babel = recipient("babel", [["grace", "2025-01-15T00:00:00.000Z"]]);
    babel.members.nodes[0]!.account.socialLinks = [
      { type: "GITHUB", url: "https://github.com/grace-gh" },
    ];
    readHost([babel]);

    expect(evaluate()).toEqual({
      label: "2026-11",
      contributions: [
        {
          kind: "administration",
          service: "open-collective",
          target: null,
          user: "grace",
          userId: "grace-id",
          userUrl: "https://opencollective.com/grace",
          github: "grace-gh",
          url: "https://opencollective.com/babel",
          date: "2026-11-01T00:00:00Z",
          count: null,
          max: 30,
          degree: 1,
          points: 30,
        },
      ],
    });
  });

  it("始めた月から、期間の終わりまでの各月で数える", () => {
    readHost([
      recipient("babel", [
        ["grace", "2025-01-15T00:00:00.000Z"],
        ["heidi", "2026-10-31T23:59:59.000Z"],
        ["ivan", "2026-12-01T00:00:00.000Z"],
      ]),
      recipient("vite", [["grace", "2026-11-30T23:59:59.000Z"]]),
    ]);
    expect(summaryOf(evaluate({ period: month("2026-09", "2026-11") }))).toEqual([
      "2026-09 grace babel",
      "2026-10 grace babel",
      "2026-10 heidi babel",
      "2026-11 grace babel",
      "2026-11 grace vite",
      "2026-11 heidi babel",
    ]);
  });

  it("全期間は、始めた月から、取得した月の前の月までとする", () => {
    readHost([recipient("babel", [["grace", "2015-10-05T00:00:00.000Z"]])]);
    const { contributions, label } = evaluate({ period: { all: true } });
    const months = contributions.map(({ date }) => date.slice(0, 7)).toSorted();
    expect(label).toBe("全期間（〜2026-11）");
    expect([months.length, months[0], months.at(-1)]).toEqual([134, "2015-10", "2026-11"]);
  });

  it("取得したあとにやめた人は、最後に確かめた月まで数える", () => {
    const since = "2026-11-01T00:00:00.000Z";
    readHost([
      recipient("babel", [
        ["grace", since],
        ["heidi", since],
      ]),
    ]);
    readHost([recipient("babel", [["heidi", since]])], "2027-02-01T00:00:00.000Z");
    expect(summaryOf(evaluate({ period: month("2026-12", "2027-01") }))).toEqual([
      "2026-12 grace babel",
      "2026-12 heidi babel",
      "2027-01 heidi babel",
    ]);
  });

  it("取得した月の前の月までしか、評価できない", () => {
    readHost([recipient("babel", [["grace", "2025-01-15T00:00:00.000Z"]])]);
    expect(() => evaluate({ period: month("2026-11", "2026-12") })).toThrow(
      "データが足りない月があります: 2026-12\n先に取得してください: node src/infra/open-collective/fetch.ts --from 2026-11 --to 2026-12",
    );
  });
});

// --------------------------------------------------
// 対象
// --------------------------------------------------

describe("対象の寄付先", () => {
  const admins: [string, string][] = [["grace", "2025-01-15T00:00:00.000Z"]];

  it("名前があれば、その寄付先だけを、預かり先を問わず数える", () => {
    readHost([recipient("babel", admins)]);
    readNamed(recipient("nixos", admins, { host: { slug: "nixos_org" } }));

    const nixos = target({ name: "nixos", openCollective: ["NixOS"] });
    expect(summaryOf(evaluate({ target: nixos }))).toEqual(["2026-11 grace nixos"]);
    expect(evaluate({ target: nixos }).contributions[0]!.target).toBe("nixos");
    // 対象を省いたときは、名前を指定して読んだ、ほかの預かり先の寄付先を数えない。
    expect(summaryOf(evaluate())).toEqual(["2026-11 grace babel"]);
  });

  it("名前がなければ、登録されたリポジトリのURLで探す", () => {
    readHost([
      recipient("babel", admins, { repositoryUrl: "https://github.com/babel/babel" }),
      recipient("vite", admins),
    ]);
    const babel = target({ repositories: ["babel/babel"] });
    expect(summaryOf(evaluate({ target: babel }))).toEqual(["2026-11 grace babel"]);
    // URLは寄付先が自分で登録するため、別のOSSのものでないかを確かめられるようにする。
    expect(log).toHaveBeenCalledWith(expect.stringContaining("https://opencollective.com/babel"));
  });

  it("名前もリポジトリも空なら、データベースがなくても、その旨を表示して0件にする", () => {
    const result = evaluate({ database: join(directory, "none.db"), target: target() });
    expect(result).toEqual({ contributions: [], label: "2026-11" });
    expect(log).toHaveBeenCalledExactlyOnceWith(
      "対象のファイルのopenCollectiveとrepositoriesが空のため、0件になります。",
    );
  });
});
