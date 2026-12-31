/** @see ./evaluate.ts */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { openDatabase } from "../../infra/common/database.ts";
import type { Period } from "../../infra/common/period.ts";
import { target } from "../../infra/common/testing.ts";
import {
  commit,
  crawlFake,
  discussion,
  type FakeRepository,
  issue,
  pullRequest,
  repository,
  user,
} from "../../infra/github/testing.ts";
import { evaluateCode } from "./evaluate.ts";

let directory: string;
let database: string;
let db: DatabaseSync;
let log: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "find-contrib-"));
  database = join(directory, "github.db");
  db = openDatabase(database, new URL("../../infra/github/schema.sql", import.meta.url));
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

const AT = "2026-11-03T01:00:00Z";
const month = (from: string, to = from): Period => ({ all: false, from, to });
const hono = target({ repositories: ["honojs/hono"] });

/** Honoの貢献を取得する。 */
const add = (changes: Partial<FakeRepository>, period?: Period) =>
  crawlFake(db, [repository("honojs/hono", changes)], { target: hono }, period);

const evaluate = (changes: Partial<Parameters<typeof evaluateCode>[0]> = {}) =>
  evaluateCode({ database, period: month("2026-11"), target: hono, ...changes });

/** 種類、名前、URLの末尾を返す。 */
const summary = ({ contributions }: ReturnType<typeof evaluate>) =>
  contributions.map(({ kind, user: name, url }) => [
    kind,
    name,
    url.replace("https://github.com/honojs/hono/", ""),
  ]);

const merged = { associatedPullRequests: { nodes: [{ state: "MERGED" }] } };
const by = (login: string, type?: string) => ({ author: user(login, type) });

// --------------------------------------------------
// 点
// --------------------------------------------------

describe("コードの評価", () => {
  it("種類ごとの点を付け、アカウントの数値のIDを文字列で入れる", async () => {
    await add({
      pullRequests: [pullRequest(1, AT, { ...by("alice"), reviewers: [user("bob")] })],
      commits: [commit("abc", AT, { author: { user: user("carol") } })],
      issues: [issue(2, AT, by("dave"))],
      discussions: [discussion(3, AT, { answer: { databaseId: 9, author: user("erin") } })],
    });
    const result = evaluate();
    expect(result.label).toBe("2026-11");
    expect(result.contributions[0]).toEqual({
      kind: "pull_request",
      service: "github",
      target: "hono",
      user: "alice",
      userId: String(user("alice").databaseId),
      userUrl: "https://github.com/alice",
      github: "alice",
      url: "https://github.com/honojs/hono/pull/1",
      date: AT,
      count: null,
      max: 100,
      degree: 1,
      points: 100,
    });
    expect(
      result.contributions.map(({ kind, user: name, url, points }) => [kind, name, url, points]),
    ).toEqual([
      ["pull_request", "alice", "https://github.com/honojs/hono/pull/1", 100],
      ["direct_commit", "carol", "https://github.com/honojs/hono/commit/abc", 100],
      ["review", "bob", "https://github.com/honojs/hono/pull/1", 50],
      ["completed_issue", "dave", "https://github.com/honojs/hono/issues/2", 30],
      [
        "discussion_answer",
        "erin",
        "https://github.com/honojs/hono/discussions/3#discussioncomment-9",
        30,
      ],
    ]);
  });

  it("Botと、削除されたアカウントを数えない", async () => {
    const others = [user("renovate", "Bot"), user("hono-kun[bot]"), user("org", "Organization")];
    await add({
      pullRequests: [...others, null].map((author, index) =>
        pullRequest(index + 1, AT, { author }),
      ),
      commits: [...others, null].map((author, index) =>
        commit(`oid-${index}`, AT, { author: { user: author } }),
      ),
    });
    expect(evaluate().contributions).toEqual([]);
  });

  it("自分のPRのレビューと、自分の質問への回答を数えない", async () => {
    await add({
      pullRequests: [
        pullRequest(1, AT, { ...by("alice"), reviewers: [user("alice")] }),
        pullRequest(2, AT, { author: null, reviewers: [user("bob")] }),
      ],
      discussions: [
        discussion(3, AT, { ...by("bob"), answer: { databaseId: 9, author: user("bob") } }),
        discussion(4, AT, { author: null, answer: { databaseId: 10, author: user("carol") } }),
      ],
    });
    expect(summary(evaluate())).toEqual([
      ["pull_request", "alice", "pull/1"],
      ["review", "bob", "pull/2"],
      ["discussion_answer", "carol", "discussions/4#discussioncomment-10"],
    ]);
  });

  it("1つのPRへのレビューは、1人1件にする", async () => {
    const bob = user("bob");
    await add({
      pullRequests: [
        pullRequest(1, AT, { author: null, reviewers: [bob, bob, user("carol"), bob] }),
        pullRequest(2, AT, { author: null, reviewers: [bob] }),
      ],
    });
    expect(summary(evaluate())).toEqual([
      ["review", "bob", "pull/1"],
      ["review", "carol", "pull/1"],
      ["review", "bob", "pull/2"],
    ]);
  });

  it("直接コミットは、1人1日を1件とし、最初のコミットのURLと日時にする", async () => {
    await add({
      commits: [
        commit("late", "2026-11-03T23:59:59Z"),
        commit("first-b", "2026-11-03T00:00:00Z"),
        commit("first-a", "2026-11-03T00:00:00Z"),
        commit("next", "2026-11-04T00:00:00Z"),
        commit("bob", "2026-11-03T12:00:00Z", { author: { user: user("bob") } }),
        commit("merge", "2026-11-05T00:00:00Z", { parents: { totalCount: 2 } }),
        commit("reviewed", "2026-11-06T00:00:00Z", merged),
        commit("reviewed-first", "2026-11-07T00:00:00Z", merged),
        commit("direct-second", "2026-11-07T01:00:00Z"),
      ],
    });
    const { contributions } = evaluate();
    expect(contributions.map(({ url, date }) => [url.split("/").at(-1), date])).toEqual([
      ["first-a", "2026-11-03T00:00:00Z"],
      ["bob", "2026-11-03T12:00:00Z"],
      ["next", "2026-11-04T00:00:00Z"],
      ["direct-second", "2026-11-07T01:00:00Z"],
    ]);
  });

  it("月の両端で分け、3か月をまとめた貢献は、1か月ずつのものを合わせたものと同じになる", async () => {
    const dates = ["2026-08-31T23:59:59Z", "2026-09-01T00:00:00Z", "2026-10-31T23:59:59Z", AT];
    await add(
      {
        pullRequests: dates.map((date, index) =>
          pullRequest(index + 1, date, { reviewers: [user("bob")] }),
        ),
        commits: dates.map((date, index) => commit(`oid-${index}`, date)),
      },
      month("2026-09", "2026-11"),
    );
    const whole = evaluate({ period: month("2026-09", "2026-11") }).contributions;
    const months = ["2026-09", "2026-10", "2026-11"].flatMap(
      (name) => evaluate({ period: month(name) }).contributions,
    );
    expect(whole).toHaveLength(9);
    const key = ({ kind, url }: (typeof whole)[number]) => `${kind} ${url}`;
    expect(whole.map(key).toSorted()).toEqual(months.map(key).toSorted());
  });
});

// --------------------------------------------------
// 対象と、足りないデータ
// --------------------------------------------------

describe("対象のリポジトリ", () => {
  it("--min-starsは、その数以上のリポジトリだけを数え、targetをリポジトリの名前にする", async () => {
    const pullRequests = [pullRequest(1, AT)];
    await crawlFake(
      db,
      [
        repository("a/few", { stargazerCount: 500, pullRequests }),
        repository("b/many", { stargazerCount: 5000, pullRequests }),
      ],
      { minStars: 100 },
    );
    const targets = (minStars: string) =>
      evaluate({ target: null, minStars }).contributions.map((found) => found.target);
    expect(targets("1000")).toEqual(["b/many"]);
    expect(targets("100")).toEqual(["a/few", "b/many"]);
  });

  it("名前が変わったリポジトリは、今の名前のURLにする", async () => {
    const source = repository("honojs/hono", {
      oldNames: ["yusukebe/hono"],
      pullRequests: [pullRequest(1, AT)],
    });
    const old = target({ repositories: ["yusukebe/hono"] });
    await crawlFake(db, [source], { target: old });
    expect(evaluate({ target: old }).contributions.map(({ url }) => url)).toEqual([
      "https://github.com/honojs/hono/pull/1",
    ]);
  });

  it("読んでいない月とリポジトリを、取得のコマンドと一緒に表示する", async () => {
    await add({});
    expect(() => evaluate({ period: month("2026-10", "2026-11") })).toThrow(
      "データが足りない月があります: 2026-10\n先に取得してください: node src/infra/github/fetch.ts --from 2026-10 --to 2026-11 --target {対象のファイル}",
    );
    const two = target({ repositories: ["honojs/hono", "honojs/node-server"] });
    expect(() => evaluate({ target: two })).toThrow("honojs/node-server");
    expect(() => evaluate({ target: null, minStars: "100" })).toThrow(
      "node src/infra/github/fetch.ts --month 2026-11 --min-stars 100",
    );
  });

  it("全期間は、最初から読んでいれば先月までを数え、月を指定した取得だけならエラーにする", async () => {
    const pullRequests = [pullRequest(1, "2015-01-01T00:00:00Z"), pullRequest(2, AT)];
    await add({ pullRequests });
    expect(() => evaluate({ period: { all: true } })).toThrow(
      "全期間のデータがありません。\n先に取得してください: node src/infra/github/fetch.ts --all --target {対象のファイル}",
    );
    await add({ pullRequests }, { all: true });
    const { contributions, label } = evaluate({ period: { all: true } });
    expect(contributions).toHaveLength(2);
    expect(label).toBe("全期間（〜2026-11）");
  });

  it("--targetと--min-starsの、どちらか1つが要る", () => {
    expect(() => evaluate({ target: null })).toThrow("どちらか1つ");
    expect(() => evaluate({ minStars: "100" })).toThrow("どちらか1つ");
  });

  it("repositoriesが空なら、データベースがなくても、その旨を表示して0件にする", () => {
    const result = evaluate({ database: join(directory, "none.db"), target: target() });
    expect(result).toEqual({ contributions: [], label: "2026-11" });
    expect(log).toHaveBeenCalledExactlyOnceWith(
      "対象のファイルのrepositoriesが空のため、0件になります。",
    );
  });
});
