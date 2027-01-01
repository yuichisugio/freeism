/** @see ./evaluate.ts */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { openDatabase, upsert } from "../../infra/common/database.ts";
import type { Period } from "../../infra/common/period.ts";
import { target } from "../../infra/common/testing.ts";
import { evaluateGithubSponsorships } from "./evaluate.ts";

const AT = "2026-12-02T00:00:00.000Z";
const month = (from: string, to = from): Period => ({ all: false, from, to });
const hono = target({ repositories: ["HonoJS/Hono"] });

let directory: string;
let database: string;
let db: DatabaseSync;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "find-contrib-"));
  database = join(directory, "github-sponsors.db");
  db = openDatabase(database, new URL("../../infra/github-sponsors/schema.sql", import.meta.url));
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  db.close();
  rmSync(directory, { recursive: true });
  vi.restoreAllMocks();
});

// --------------------------------------------------
// データと実行
// --------------------------------------------------

const ids: Record<string, number> = { yusukebe: 1, other: 2, alice: 3, acme: 4, robot: 5 };

function save(login: string, type = "User") {
  upsert(db, "accounts", { id: ids[login]!, login, type });
}

/** 支援を1行保存する。 */
function add(sponsored: string, sponsor: string, at: string, type = "User") {
  save(sponsored);
  save(sponsor, type);
  upsert(db, "sponsorships", {
    sponsored_id: ids[sponsored]!,
    sponsor_id: ids[sponsor]!,
    month: at,
  });
}

/** 全体の回を、readAtに読み終えたことにする。 */
const finishRound = (readAt = AT) =>
  upsert(db, "rounds", { id: 1, started_at: readAt, finished_at: readAt });

const read = (kind: string, name: string, readAt = AT) =>
  upsert(db, "units", { kind, name, status: "done", fetched_at: readAt });

/** honoの支援先はyusukebeだけ、として読み終えたことにする。 */
function readHono() {
  save("yusukebe");
  upsert(db, "repository_maintainers", { repository: "honojs/hono", sponsored_id: 1 });
  read("repository", "honojs/hono");
  read("sponsorable", "1");
}

const evaluate = (changes: Partial<Parameters<typeof evaluateGithubSponsorships>[0]> = {}) =>
  evaluateGithubSponsorships({ database, period: month("2026-11"), target: null, ...changes });

const linesOf = ({ contributions }: ReturnType<typeof evaluate>) =>
  contributions.map(({ date, user, url }) =>
    [date.slice(0, 7), user, url.split("/").at(-1)].join(" "),
  );

// --------------------------------------------------
// 点
// --------------------------------------------------

describe("GitHub Sponsorsの評価", () => {
  it("1人、1つの支援先、1か月を、20点の1件にする", () => {
    add("yusukebe", "alice", "2026-11");
    finishRound();

    expect(evaluate()).toEqual({
      label: "2026-11",
      contributions: [
        {
          kind: "sponsorship",
          service: "github",
          target: null,
          user: "alice",
          userId: "3",
          userUrl: "https://github.com/alice",
          github: "alice",
          url: "https://github.com/sponsors/yusukebe",
          date: "2026-11-01T00:00:00Z",
          count: null,
          max: 20,
          degree: 1,
          points: 20,
        },
      ],
    });
  });

  it("団体は数え、Botと自分自身への支援は数えない", () => {
    add("yusukebe", "acme", "2026-11", "Organization");
    add("yusukebe", "robot", "2026-11", "Bot");
    add("yusukebe", "yusukebe", "2026-11");
    finishRound();
    expect(linesOf(evaluate())).toEqual(["2026-11 acme yusukebe"]);
  });

  it("期間の外の月は数えず、--allは読んだ月の前の月までを数える", () => {
    add("yusukebe", "alice", "2026-10");
    add("yusukebe", "alice", "2026-11");
    add("yusukebe", "alice", "2026-12");
    finishRound();
    expect(linesOf(evaluate())).toEqual(["2026-11 alice yusukebe"]);

    const all = evaluate({ period: { all: true } });
    expect(all.label).toBe("全期間（〜2026-11）");
    expect(linesOf(all)).toEqual(["2026-10 alice yusukebe", "2026-11 alice yusukebe"]);
  });

  it("期間の終わりより後に始めた回がなければ、取得のコマンドを表示する", () => {
    finishRound("2026-11-30T00:00:00.000Z");
    expect(() => evaluate()).toThrow(
      "データが足りない月があります: 2026-11\n先に取得してください: node src/infra/github-sponsors/fetch.ts",
    );
  });
});

// --------------------------------------------------
// 対象
// --------------------------------------------------

describe("対象の支援先", () => {
  it("リポジトリの支援先への支援だけを数える", () => {
    readHono();
    add("yusukebe", "alice", "2026-11");
    add("other", "alice", "2026-11");
    const result = evaluate({ target: hono });
    expect(linesOf(result)).toEqual(["2026-11 alice yusukebe"]);
    expect(result.contributions[0]!.target).toBe("hono");
  });

  it("支援先のないリポジトリは、読んでいれば0件にする", () => {
    read("repository", "honojs/hono");
    expect(evaluate({ target: hono }).contributions).toEqual([]);
  });

  it.each([
    ["リポジトリを読んでいない", () => finishRound()],
    [
      "支援先を期間の終わりより後に読んでいない",
      () => {
        readHono();
        read("sponsorable", "1", "2026-11-30T00:00:00.000Z");
      },
    ],
  ])("%sと、対象を付けた取得のコマンドを表示する", (_case, prepare) => {
    prepare();
    expect(() => evaluate({ target: hono })).toThrow(
      "データが足りない月があります: 2026-11\n先に取得してください: node src/infra/github-sponsors/fetch.ts --target {対象のファイル}",
    );
  });

  it("repositoriesが空なら、データベースがなくても、その旨を表示して0件にする", () => {
    const result = evaluate({ database: join(directory, "none.db"), target: target() });
    expect(result).toEqual({ contributions: [], label: "2026-11" });
  });
});
