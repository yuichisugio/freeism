/** @see ./evaluate.ts */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { openDatabase, upsert } from "../../infra/common/database.ts";
import type { Period } from "../../infra/common/period.ts";
import { target } from "../../infra/common/testing.ts";
import { listUnit } from "../../infra/github/source.ts";
import type { Contribution } from "../common/contribution.ts";
import { trimError } from "../common/score.ts";
import { evaluateCode } from "./evaluate.ts";
import { type Kind, KINDS } from "./factors.ts";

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
// データ
// --------------------------------------------------

type Row = Record<string, SQLInputValue>;

const AT = "2026-11-03T01:00:00Z";
const OLD = "2010-01-01T00:00:00Z";
/** どのリポジトリに入れるかを省いたときの、リポジトリのID。 */
const HONO = "R_honojs/hono";

const ids = new Map<string | null, number>();
/** 名前ごとに、いつも同じIDのアカウントを入れて、IDを返す。 */
function person(login: string, type = "User"): number {
  if (!ids.has(login)) ids.set(login, ids.size + 1);
  const id = ids.get(login)!;
  upsert(db, "users", { id, login, type });
  return id;
}

/**
 * 最初から読み終えたリポジトリを入れる。
 * 時期の倍率が1になるように、10年より前に作られたものにする。
 */
function repository(name: string, changes: Row = {}, read: Row = {}) {
  const id = `R_${name}`;
  upsert(db, "repositories", { id, name, stars: 100, created_at: OLD, ...changes });
  upsert(db, "reads", {
    repository_id: id,
    path: "",
    from_month: "",
    read_at: "2026-12-05T00:00:00Z",
    ...read,
  });
}

const NO_REACTION = { good: 0, bad: 0 };

/** aliceが作って、まだ開いているPR。 */
const pullRequest = (number: number, changes: Row = {}) =>
  upsert(db, "pull_requests", {
    repository_id: HONO,
    number,
    author_id: person("alice"),
    created_at: AT,
    state: "OPEN",
    lines: 0,
    characters: 0,
    ...NO_REACTION,
    ...changes,
  });

/** aliceが作ってすぐに、自分でマージしたPR。 */
const merged = (number: number, at: string, changes: Row = {}) =>
  pullRequest(number, {
    created_at: at,
    state: "MERGED",
    merged_at: at,
    closed_at: at,
    closer_id: person("alice"),
    ...changes,
  });

/** aliceが作って、まだ開いているIssue。 */
const issue = (number: number, changes: Row = {}) =>
  upsert(db, "issues", {
    repository_id: HONO,
    number,
    author_id: person("alice"),
    created_at: AT,
    state: "OPEN",
    closed_automatically: 0,
    characters: 0,
    ...NO_REACTION,
    ...changes,
  });

/** aliceが作ってすぐに閉じたIssue。 */
const closedIssue = (number: number, at: string, changes: Row = {}) =>
  issue(number, {
    created_at: at,
    state: "COMPLETED",
    closed_at: at,
    closer_id: person("alice"),
    ...changes,
  });

/** aliceが作って、まだ回答のないDiscussion。 */
const discussion = (number: number, changes: Row = {}) =>
  upsert(db, "discussions", {
    repository_id: HONO,
    number,
    author_id: person("alice"),
    created_at: AT,
    state: "OPEN",
    characters: 0,
    ...NO_REACTION,
    ...changes,
  });

/** すぐに選ばれた回答の列。 */
const answer = (login: string, at: string, changes: Row = {}): Row => ({
  answer_id: 9,
  answerer_id: person(login),
  answered_at: at,
  chosen_at: at,
  answer_characters: 0,
  answer_good: 0,
  answer_bad: 0,
  ...changes,
});

/** authorsが作った、PRを通らないコミット。 */
function commit(oid: string, at: string, authors: string[], changes: Row = {}) {
  upsert(db, "commits", {
    repository_id: HONO,
    oid,
    committed_at: at,
    authored_at: at,
    parent_count: 1,
    lines: 0,
    characters: 0,
    pull_request_number: 0,
    ...changes,
  });
  for (const login of authors) {
    upsert(db, "commit_authors", { repository_id: HONO, oid, author_id: person(login) });
  }
}

let activityCount = 0;
/** loginの活動。 */
function activity(kind: string, login: string, at: string | null, changes: Row = {}) {
  const id = String(++activityCount);
  const subject = (changes.subject as string | undefined) ?? "";
  upsert(db, "activities", {
    repository_id: HONO,
    subject,
    kind,
    id,
    actor_id: person(login),
    acted_at: at,
    path: subject && `${subject}#${kind}-${id}`,
    ...changes,
  });
}

// --------------------------------------------------
// 実行
// --------------------------------------------------

const month = (from: string, to = from): Period => ({ all: false, from, to });
const hono = target({ repositories: ["honojs/hono"] });

const evaluate = (changes: Partial<Parameters<typeof evaluateCode>[0]> = {}) =>
  evaluateCode({ database, period: month("2026-11"), target: hono, ...changes });

/** 1つの種類だけを評価する。 */
const evaluateKind = (kind: Kind, period: Period = month("2026-11")) =>
  evaluate({ kinds: [kind], period }).contributions;

const pathOf = ({ url }: Contribution) => url.replace("https://github.com/honojs/hono/", "");
/** 名前と、URLの末尾を返す。 */
const summary = (contributions: Contribution[]) =>
  contributions.map((found) => [found.user, pathOf(found)]);

// --------------------------------------------------
// 点
// --------------------------------------------------

describe("GitHubでの活動の点", () => {
  beforeEach(() => repository("honojs/hono"));

  it("仕様の計算例と同じ点になる", () => {
    const opened = "2026-10-01T00:00:00Z";
    merged(1, "2026-11-02T00:00:00Z", { created_at: AT, lines: 75, characters: 500 });
    pullRequest(2, { author_id: person("bob"), created_at: opened, lines: 100 });
    activity("review", "alice", "2026-11-01T00:00:00Z", { subject: "pull/2" });
    issue(3, { author_id: person("bob"), created_at: opened });
    activity("comment", "alice", AT, {
      subject: "issues/3",
      subject_created_at: "2026-11-03T00:00:00Z",
      characters: 200,
    });
    expect(
      evaluate()
        .contributions.filter(({ user }) => user === "alice")
        .map(({ kind, points }) => [kind, points]),
    ).toEqual([
      ["pull_request", 100],
      ["opened_pull_request", 10],
      ["review", 50],
      ["comment", 7.5],
    ]);
  });

  it("基本の点、倍率の積、倍率の内訳、使った量と、アカウントの数値のIDを入れる", () => {
    repository("honojs/hono", { created_at: "2021-11-04T01:00:00Z" });
    pullRequest(1, {
      author_id: person("bob"),
      created_at: "2026-10-19T00:30:00Z",
      lines: 250,
    });
    activity("review", "alice", AT, { subject: "pull/1", characters: 1000, good: 5 });
    expect(evaluateKind("review")).toEqual([
      {
        kind: "review",
        service: "github",
        target: "hono",
        user: "alice",
        userId: String(person("alice")),
        userUrl: "https://github.com/alice",
        github: "alice",
        url: expect.stringMatching("^https://github.com/honojs/hono/pull/1#review-"),
        date: AT,
        count: null,
        max: 50,
        degree: 1.25 ** 4,
        points: 50 * 1.25 ** 4,
        factors: { work: 1.25, reaction: 1.25, speed: 1.25, period: 1.25 },
        amounts: { lines: 250, characters: 1000, good: 5, bad: 0, days: 15, repositoryDays: 1825 },
      },
    ]);
  });

  it("日数は、24時間ごとに数え、リポジトリや元の件より前の活動は0日とする", () => {
    repository("honojs/hono", { created_at: "2026-11-05T00:00:00Z" });
    const subject = { subject: "issues/1", subject_created_at: "2026-11-03T12:00:00Z" };
    for (const at of ["2026-11-03T11:00:00Z", "2026-11-04T11:59:59Z", "2026-11-06T12:00:00Z"]) {
      activity("comment", "alice", at, subject);
    }
    expect(evaluateKind("comment").map(({ amounts }) => amounts)).toMatchObject([
      { days: 0, repositoryDays: 0 },
      { days: 0, repositoryDays: 0 },
      { days: 3, repositoryDays: 1 },
    ]);
  });

  it("悪い反応の多い活動は、マイナスの点にする", () => {
    activity("comment", "alice", AT, { subject: "issues/1", characters: 200, bad: 20 });
    expect(evaluateKind("comment")[0]!.points).toBeCloseTo(-1, 10);
  });
});

// --------------------------------------------------
// 数える人
// --------------------------------------------------

describe("数える人", () => {
  beforeEach(() => repository("honojs/hono"));

  it("Bot、団体、削除されたアカウントを数えない", () => {
    const authors = [
      person("renovate", "Bot"),
      person("hono-kun[bot]"),
      person("org", "Organization"),
      null,
    ];
    for (const [index, author_id] of authors.entries()) {
      merged(index + 1, AT, { author_id, closer_id: author_id });
    }
    commit("abc", AT, ["hono-kun[bot]"]);
    activity("comment", "renovate", AT, { subject: "pull/1" });
    person("renovate", "Bot");
    expect(evaluate().contributions).toEqual([]);
  });

  it("config.jsonに書いた自動化のアカウントを、大文字と小文字を区別せずに除く", () => {
    merged(1, AT, { author_id: person("Claude") });
    commit("abc", AT, ["Claude", "Copilot", "bob"], { pull_request_number: 1 });
    expect(summary(evaluateKind("co_author"))).toEqual([["bob", "pull/1"]]);
    expect(evaluateKind("pull_request")).toEqual([]);
  });

  it("自分のPRとIssueを閉じたこと、自分のPRへのレビュー、自分の質問への回答、自分へのリアクションを数えない", () => {
    const by = (login: string) => ({ author_id: person(login), closer_id: person("alice") });
    merged(1, AT, by("alice"));
    merged(2, AT, by("bob"));
    closedIssue(3, AT, by("alice"));
    closedIssue(4, AT, by("bob"));
    discussion(5, answer("alice", AT));
    discussion(6, { author_id: person("bob"), ...answer("alice", AT) });
    for (const number of [1, 2]) {
      activity("review", "alice", AT, { subject: `pull/${number}`, path: `pull/${number}` });
    }
    for (const login of ["alice", "bob"]) {
      activity("reaction", "alice", AT, { subject: login, path: login, author_id: person(login) });
    }
    const kinds: Kind[] = [
      "review",
      "pull_request_close",
      "issue_close",
      "discussion_answer",
      "reaction",
    ];
    expect(kinds.map((kind) => summary(evaluateKind(kind)))).toEqual([
      [["alice", "pull/2"]],
      [["alice", "pull/2"]],
      [["alice", "issues/4"]],
      [["alice", "discussions/6#discussioncomment-9"]],
      [["alice", "bob"]],
    ]);
  });

  it("削除されたアカウントの件への活動は数える", () => {
    merged(1, AT, { author_id: null });
    activity("review", "alice", AT, { subject: "pull/1", path: "pull/1" });
    activity("reaction", "alice", AT, { subject: "pull/1", path: "pull/1", author_id: null });
    for (const kind of ["review", "pull_request_close", "reaction"] as const) {
      expect(summary(evaluateKind(kind))).toEqual([["alice", "pull/1"]]);
    }
  });
});

// --------------------------------------------------
// 種類ごとの決まり
// --------------------------------------------------

describe("種類ごとの決まり", () => {
  beforeEach(() => repository("honojs/hono"));

  it("共同作者は、1つのPRに1人1件とし、量は、その人のコミットの合計にする", () => {
    merged(1, AT, { lines: 900 });
    const inPullRequest = { pull_request_number: 1, lines: 30, characters: 100 };
    commit("a", "2026-10-01T00:00:00Z", ["alice", "bob"], inPullRequest);
    commit("b", "2026-10-02T00:00:00Z", ["bob"], inPullRequest);
    // PRをマージしただけのコミット。
    commit("merge", AT, ["maintainer"], { ...inPullRequest, parent_count: 2 });
    commit("direct", AT, ["carol"]);
    const contributions = evaluateKind("co_author");
    expect(summary(contributions)).toEqual([["bob", "pull/1"]]);
    expect(contributions[0]).toMatchObject({ date: AT, amounts: { lines: 60, characters: 200 } });
  });

  it("直接コミットは、作者の全員を1人1日1件とし、量を合計し、時期は作った日時で決める", () => {
    repository("honojs/hono", { created_at: "2026-01-01T00:00:00Z" });
    const size = { lines: 10, characters: 20 };
    commit("late", "2026-11-03T23:59:59Z", ["alice"], size);
    commit("first-b", "2026-11-03T00:00:00Z", ["alice"], size);
    commit("first-a", "2026-11-03T00:00:00Z", ["alice", "bob"], {
      ...size,
      authored_at: "2026-02-01T00:00:00Z",
    });
    commit("next", "2026-11-04T00:00:00Z", ["alice"], size);
    commit("merge", "2026-11-05T00:00:00Z", ["alice"], { parent_count: 2 });
    commit("reviewed", "2026-11-06T00:00:00Z", ["alice"], { pull_request_number: 1 });
    commit("unknown", "2026-11-07T00:00:00Z", ["alice"], { pull_request_number: null });
    const contributions = evaluateKind("direct_commit");
    expect(contributions.map((found) => [found.user, pathOf(found), found.date])).toEqual([
      ["alice", "commit/first-a", "2026-11-03T00:00:00Z"],
      ["bob", "commit/first-a", "2026-11-03T00:00:00Z"],
      ["alice", "commit/next", "2026-11-04T00:00:00Z"],
    ]);
    expect(contributions.map(({ amounts }) => amounts)).toEqual([
      { lines: 30, characters: 60, repositoryDays: 31 },
      { lines: 10, characters: 20, repositoryDays: 31 },
      { lines: 10, characters: 20, repositoryDays: 307 },
    ]);
  });

  it("作られたPRは、今の状態によらず作った日に数え、量は文字数だけにする", () => {
    for (const [index, state] of ["OPEN", "CLOSED", "MERGED"].entries()) {
      pullRequest(index + 1, { state, lines: 100, characters: 40 });
    }
    const contributions = evaluateKind("opened_pull_request");
    expect(contributions.map(pathOf)).toEqual(["pull/1", "pull/2", "pull/3"]);
    expect(contributions[0]).toMatchObject({ date: AT, factors: { work: 0.5 + 2 / 27, state: 1 } });
    expect(contributions[0]!.amounts).toEqual({
      characters: 40,
      good: 0,
      bad: 0,
      repositoryDays: expect.any(Number),
    });
  });

  it("レビューは、1つのPRに1人1件とし、最初のレビューの月に、すべてのレビューの量と反応で数える", () => {
    pullRequest(1, { author_id: person("bob"), created_at: "2026-10-01T00:00:00Z", lines: 7 });
    const review = (login: string, at: string, characters: number) =>
      activity("review", login, at, { subject: "pull/1", characters, good: 1, bad: 2 });
    review("alice", "2026-12-01T00:00:00Z", 40);
    review("alice", "2026-10-31T23:59:59Z", 10);
    review("alice", "2026-11-05T00:00:00Z", 20);
    review("carol", "2026-11-06T00:00:00Z", 5);

    const counted = (period: Period) =>
      evaluateKind("review", period).map(({ user, date, amounts }) => [user, date, amounts]);
    const aliceRow = [
      "alice",
      "2026-10-31T23:59:59Z",
      expect.objectContaining({ lines: 7, characters: 70, good: 3, bad: 6, days: 30 }),
    ];
    const carolRow = ["carol", "2026-11-06T00:00:00Z", expect.objectContaining({ characters: 5 })];
    expect(counted(month("2026-10"))).toEqual([aliceRow]);
    expect(counted(month("2026-11"))).toEqual([carolRow]);
    expect(counted(month("2026-10", "2026-11"))).toEqual([aliceRow, carolRow]);
  });

  it("自動化のアカウントのPRへのレビューと、閉じたことは、1人1日1件にまとめ、人のPRとは分ける", () => {
    const authors = [
      person("renovate", "Bot"),
      person("renovate", "Bot"),
      person("claude"),
      person("bob"),
      person("bob"),
    ];
    for (const [index, author_id] of authors.entries()) {
      const number = index + 1;
      const at = `2026-11-03T0${number}:00:00Z`;
      const subject = `pull/${number}`;
      merged(number, at, { author_id, lines: 10 });
      activity("review", "alice", at, { subject, path: subject });
    }
    merged(6, "2026-11-04T00:00:00Z", { author_id: person("renovate", "Bot") });
    activity("review", "alice", "2026-11-04T00:00:00Z", { subject: "pull/6", path: "pull/6" });

    for (const kind of ["review", "pull_request_close"] as const) {
      const contributions = evaluateKind(kind);
      expect(contributions.map(pathOf)).toEqual(["pull/1", "pull/4", "pull/5", "pull/6"]);
      expect(contributions.map(({ amounts }) => amounts!.lines)).toEqual([30, 10, 10, 0]);
    }
  });

  it("PRを閉じたことは、マージを含み、速さを作られてからの日数で決める", () => {
    const opened = { author_id: person("bob"), created_at: "2026-10-19T00:00:00Z" };
    merged(1, AT, { ...opened, lines: 75, characters: 500 });
    merged(2, AT, { ...opened, state: "CLOSED", merged_at: null });
    const contributions = evaluateKind("pull_request_close");
    expect(contributions.map(pathOf)).toEqual(["pull/1", "pull/2"]);
    expect(contributions[0]).toMatchObject({
      factors: { work: 1, speed: 1.25, period: 1 },
      amounts: { lines: 75, characters: 500, days: 15 },
    });
  });

  it("完了したIssueは報告者に、手で閉じたことは閉じた人に付け、自動で閉じたものは閉じた人に付けない", () => {
    const by = { author_id: person("bob") };
    closedIssue(1, AT, by);
    closedIssue(2, AT, { ...by, closed_automatically: 1 });
    closedIssue(3, AT, { ...by, state: "NOT_PLANNED" });
    issue(4, by);
    expect(summary(evaluateKind("completed_issue"))).toEqual([
      ["bob", "issues/1"],
      ["bob", "issues/2"],
    ]);
    expect(summary(evaluateKind("issue_close"))).toEqual([
      ["alice", "issues/1"],
      ["alice", "issues/3"],
    ]);
    expect(evaluateKind("issue")).toHaveLength(4);
  });

  it("選ばれた回答は、選ばれた月に数え、速さは回答した日時で、量と反応は回答のもので決める", () => {
    discussion(1, {
      created_at: "2026-10-01T00:00:00Z",
      characters: 999,
      good: 9,
      ...answer("bob", AT, {
        answered_at: "2026-10-16T00:00:00Z",
        answer_characters: 500,
        answer_good: 5,
        answer_bad: 1,
      }),
    });
    expect(evaluateKind("discussion_answer")).toMatchObject([
      { user: "bob", date: AT, amounts: { characters: 500, good: 5, bad: 1, days: 15 } },
    ]);
  });

  it("リリースは、1人1日を1件とし、量と反応を合計する", () => {
    const release = (tag: string, at: string) =>
      activity("release", "alice", at, {
        subject: `releases/tag/${tag}`,
        path: `releases/tag/${tag}`,
        characters: 100,
        good: 2,
      });
    release("v1.0.1", "2026-11-03T02:00:00Z");
    release("v1.0.0", "2026-11-03T01:00:00Z");
    release("v1.1.0", "2026-11-04T00:00:00Z");
    const contributions = evaluateKind("release");
    expect(contributions.map(pathOf)).toEqual(["releases/tag/v1.0.0", "releases/tag/v1.1.0"]);
    expect(contributions.map(({ amounts }) => [amounts!.characters, amounts!.good])).toEqual([
      [200, 4],
      [100, 2],
    ]);
  });

  it("コメント、ラベル、担当、リアクション、スターは、1つずつ数える", () => {
    for (const kind of ["comment", "label", "assign", "reaction", "star"] as const) {
      for (let count = 0; count < 2; count++) {
        activity(kind, "alice", AT, { subject: "pull/1", path: "pull/1" });
      }
      expect(summary(evaluateKind(kind))).toEqual([
        ["alice", "pull/1"],
        ["alice", "pull/1"],
      ]);
    }
  });

  it("フォークは、月をまたいでも1人1件とし、最初の日に数え、URLをリポジトリにする", () => {
    activity("fork", "alice", "2026-10-03T00:00:00Z");
    activity("fork", "alice", AT);
    activity("fork", "bob", AT);
    expect(evaluateKind("fork").map(({ user, url }) => [user, url])).toEqual([
      ["bob", "https://github.com/honojs/hono"],
    ]);
    expect(evaluateKind("fork", month("2026-10", "2026-11"))).toHaveLength(2);
  });

  it("ウォッチは、全期間の評価だけで、期間の最後の日に数える", () => {
    activity("watch", "alice", null);
    expect(evaluateKind("watch", month("2020-01", "2026-11"))).toEqual([]);
    expect(evaluateKind("watch", { all: true })).toMatchObject([
      { user: "alice", date: "2026-11-30T00:00:00Z", points: 1, factors: {}, amounts: {} },
    ]);
  });
});

// --------------------------------------------------
// 期間と種類
// --------------------------------------------------

describe("期間と種類", () => {
  beforeEach(() => repository("honojs/hono", { created_at: "2024-01-01T00:00:00Z" }));

  /** 8月の末から11月までの、すべての種類の活動を入れる。 */
  function addAll() {
    const dates = [
      "2026-08-31T23:59:59Z",
      "2026-09-01T00:00:00Z",
      "2026-09-30T23:59:59Z",
      "2026-10-01T00:00:00Z",
      "2026-10-31T23:59:59Z",
      AT,
    ];
    const size = { lines: 30, characters: 70, good: 1, bad: 2 };
    for (const [index, at] of dates.entries()) {
      const number = (index + 1) * 10;
      const bot = person("renovate", "Bot");
      merged(number, at, { ...size, closer_id: person("bob") });
      merged(number + 1, at, { ...size, author_id: bot, closer_id: person("bob") });
      closedIssue(number + 2, at, { closer_id: person("bob") });
      discussion(number + 3, { created_at: at, ...answer("bob", at) });
      commit(`pr-${index}`, at, ["alice", "carol"], { pull_request_number: number });
      commit(`direct-${index}`, at, ["alice", "carol"]);
      for (const kind of ["comment", "label", "assign", "reaction", "release", "star"]) {
        activity(kind, "bob", at, { characters: 50, good: 1, subject: kind });
      }
      // この日から、月をまたいで、同じPRへのレビューとフォークをくり返す人。
      for (const again of dates.slice(index)) {
        for (const reviewed of [10, 11, 20, 21]) {
          const subject = `pull/${reviewed}`;
          activity("review", `reviewer-${index}`, again, { subject, characters: 50, bad: 1 });
        }
        activity("fork", `reviewer-${index}`, again);
      }
    }
    activity("watch", "bob", null);
  }

  it("3か月をまとめた貢献は、1か月ずつのものを合わせたものと、件も点も同じになる", () => {
    addAll();
    const whole = evaluate({ period: month("2026-09", "2026-11") }).contributions;
    const months = ["2026-09", "2026-10", "2026-11"].flatMap(
      (name) => evaluate({ period: month(name) }).contributions,
    );
    const key = ({ kind, user, url, date }: Contribution) => `${kind} ${user} ${url} ${date}`;
    const sorted = (contributions: Contribution[]) =>
      contributions.toSorted((a, b) => (key(a) < key(b) ? -1 : 1));
    expect(sorted(whole)).toEqual(sorted(months));

    const total = (contributions: Contribution[]) =>
      trimError(contributions.reduce((sum, { points }) => sum + points, 0));
    expect(total(whole)).toBe(total(months));
    const counted = new Set(whole.map(({ kind }) => kind));
    expect(KINDS.filter((kind) => !counted.has(kind))).toEqual(["watch"]);
  });

  it("全期間の評価に、19種類のすべてが出る", () => {
    addAll();
    const { contributions, label } = evaluate({ period: { all: true } });
    expect([...new Set(contributions.map(({ kind }) => kind))]).toEqual(KINDS);
    expect(label).toBe("全期間（〜2026-11）");
  });

  it("kindsを指定すると、書いた種類だけを数える", () => {
    addAll();
    const kinds = new Set(
      evaluate({ kinds: ["issue", "comment"] }).contributions.map(({ kind }) => kind),
    );
    expect([...kinds]).toEqual(["issue", "comment"]);
  });
});

// --------------------------------------------------
// 対象と、足りないデータ
// --------------------------------------------------

describe("対象のリポジトリ", () => {
  it("--min-starsは、その数以上のリポジトリだけを数え、targetをリポジトリの名前にする", () => {
    for (const [name, stars] of [
      ["a/few", 500],
      ["b/many", 5000],
    ] as const) {
      repository(name, { stars, listed_at: AT });
      merged(1, AT, { repository_id: `R_${name}` });
    }
    upsert(db, "units", { kind: "list", name: listUnit(100, "2026-11"), fetched_at: AT });
    const targets = (minStars: string) =>
      evaluate({ target: null, minStars, kinds: ["pull_request"] }).contributions.map(
        (found) => found.target,
      );
    expect(targets("1000")).toEqual(["b/many"]);
    expect(targets("100")).toEqual(["a/few", "b/many"]);
  });

  it("名前が変わったリポジトリは、今の名前のURLにする", () => {
    repository("honojs/hono");
    upsert(db, "repository_names", { name: "yusukebe/hono", repository_id: HONO });
    issue(1);
    const old = target({ repositories: ["yusukebe/hono"] });
    expect(evaluate({ target: old }).contributions.map(({ url }) => url)).toEqual([
      "https://github.com/honojs/hono/issues/1",
    ]);
  });

  it("読んでいない月とリポジトリを、取得のコマンドと一緒に表示する", () => {
    repository("honojs/hono", {}, { from_month: "2026-11" });
    expect(() => evaluate({ period: month("2026-10", "2026-11") })).toThrow(
      "データが足りない月があります: 2026-10\n先に取得してください: node src/infra/github/fetch.ts --from 2026-10 --to 2026-11 --target {対象のファイル}",
    );
    const two = target({ repositories: ["honojs/hono", "honojs/node-server"] });
    expect(() => evaluate({ target: two })).toThrow("honojs/node-server");
    expect(() => evaluate({ target: null, minStars: "100" })).toThrow(
      "node src/infra/github/fetch.ts --month 2026-11 --min-stars 100",
    );
  });

  it("全期間は、最初から読んでいなければエラーにする", () => {
    repository("honojs/hono", {}, { from_month: "2026-11" });
    expect(() => evaluate({ period: { all: true } })).toThrow(
      "全期間のデータがありません。\n先に取得してください: node src/infra/github/fetch.ts --all --target {対象のファイル}",
    );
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
