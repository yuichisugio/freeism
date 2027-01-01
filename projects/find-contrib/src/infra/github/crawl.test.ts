/** @see ./crawl.ts */
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createClient } from "../common/client.ts";
import { openDatabase } from "../common/database.ts";
import { monthsBetween, type Period } from "../common/period.ts";
import { stopAfter, target } from "../common/testing.ts";
import { crawlGithub } from "./crawl.ts";
import { coverage, findRepositories, type RepositoryScope } from "./source.ts";
import {
  associated,
  commit,
  discussion,
  event,
  fakeGithub,
  type FakeRepository,
  issue,
  pullRequest,
  reaction,
  release,
  repository,
  text,
  user,
} from "./testing.ts";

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
const hono: RepositoryScope = { target: target({ repositories: ["honojs/hono"] }) };
const honojs = (changes: Partial<FakeRepository>) => repository("honojs/hono", changes);

/** 偽のGitHubを読み、受けた問い合わせを返す。 */
async function crawl(
  db: DatabaseSync,
  repositories: FakeRepository[],
  {
    scope = hono,
    period = month("2026-11"),
    now = "2026-12-05T00:00:00.000Z",
    elapsed = () => 0,
    limit = Infinity,
    beforeReply,
    refreshBefore,
  }: {
    scope?: RepositoryScope;
    period?: Period;
    now?: string;
    refreshBefore?: string;
    /** 始めてからたった時間（ミリ秒）を返す。 */
    elapsed?: () => number;
    limit?: number;
    beforeReply?: Parameters<typeof fakeGithub>[1];
  } = {},
) {
  const { fetch, requests } = fakeGithub(repositories, beforeReply);
  const client = createClient({ requestsPerSecond: 1e6, fetch, sleep: async () => {} });
  try {
    await crawlGithub({
      db,
      client: stopAfter(client, limit),
      scope,
      period,
      refreshBefore,
      now: () => new Date(Date.parse(now) + elapsed()),
    });
  } catch (error) {
    if ((error as Error).message !== "中断") throw error;
  }
  return requests;
}

type Requests = Awaited<ReturnType<typeof crawl>>;
const pagesOf = (requests: Requests) =>
  requests.filter(({ operation }) => operation === "RepositoryPage");
const restsOf = (requests: Requests) => requests.filter(({ operation }) => operation === "Rest");

const rows = (db: DatabaseSync, table: string) => db.prepare(`SELECT * FROM ${table}`).all();
/** kindの活動を、idの順に返す。 */
const activities = (db: DatabaseSync, kind: string) =>
  db.prepare("SELECT * FROM activities WHERE kind = ? ORDER BY subject, id").all(kind);
const idsOf = (db: DatabaseSync, kind: string) => activities(db, kind).map((row) => row.id);
const numbersOf = (db: DatabaseSync, table: string) =>
  db
    .prepare(`SELECT number FROM ${table} ORDER BY number`)
    .all()
    .map(({ number }) => number as number);

/** 取得した中身を、すべて返す。 */
const contentsOf = (db: DatabaseSync) =>
  [
    "pull_requests",
    "issues",
    "discussions",
    "commits",
    "commit_authors",
    "activities",
    "path_pull_requests",
    "users",
  ]
    .map((table) => rows(db, table))
    .flat();

/** 対象のリポジトリの、足りない月を返す。 */
const missing = (db: DatabaseSync, from: string, to: string, scope: RepositoryScope = hono) =>
  coverage(
    db,
    findRepositories(db, scope, "").map(({ id }) => ({ id, path: "" })),
  ).missing(from, to);

const id = (login: string) => user(login).databaseId;
/** 2026年11月の、minute分目の日時を返す。 */
const at = (minute: number) =>
  new Date(Date.parse("2026-11-01T00:00:00Z") + minute * 60_000).toISOString().slice(0, 19) + "Z";
const times = <T>(count: number, make: (index: number) => T) =>
  Array.from({ length: count }, (_, index) => make(index + 1));

// --------------------------------------------------
// 1つのリポジトリ
// --------------------------------------------------

describe("リポジトリの取得", () => {
  it("リポジトリとアカウントの、使う項目だけを保存する", async () => {
    const db = open();
    const bot = user("renovate", "Bot");
    await crawl(db, [honojs({ pullRequests: [pullRequest(1, at(1), { author: bot })] })]);
    expect(rows(db, "users")).toEqual([{ id: id("renovate"), login: "renovate", type: "Bot" }]);
    expect(rows(db, "repositories")).toEqual([
      {
        id: "R_honojs/hono",
        name: "honojs/hono",
        stars: 100,
        created_at: "2021-12-14T00:00:00Z",
        active_at: null,
        listed_at: null,
      },
    ]);
  });

  it("PRではBot、コミットではUserとして返る自動化のアカウントは、Botのままにする", async () => {
    const db = open();
    const bot = user("copilot-swe-agent", "Bot");
    const asCommitter = { ...user("Copilot"), databaseId: bot.databaseId };
    const commits = [commit("a", at(1), { authors: [asCommitter] })];
    await crawl(db, [honojs({ pullRequests: [pullRequest(1, at(1), { author: bot })], commits })]);
    expect(rows(db, "users")).toEqual([
      { id: bot.databaseId, login: "copilot-swe-agent", type: "Bot" },
    ]);
  });

  it("更新の順に並んでいないDiscussionの一覧も、抜けなく読む", async () => {
    const db = open();
    const discussions = times(60, (index) => discussion(index, at(index)));
    const old = "2026-10-05T00:00:00Z";
    discussions.push(discussion(61, old, { sortedAt: at(61) }));
    await crawl(db, [honojs({ discussions })]);
    expect(numbersOf(db, "discussions")).toEqual(times(60, (index) => index));
  });

  it("期間より前に更新されたものが出たら、次のページを読まない", async () => {
    const db = open();
    const old = times(200, (index) => pullRequest(index, "2026-10-05T00:00:00Z"));
    const requests = await crawl(db, [honojs({ pullRequests: [...old, pullRequest(201, at(1))] })]);
    expect(pagesOf(requests)).toHaveLength(1);
    expect(numbersOf(db, "pull_requests")).toEqual([201]);
    expect(missing(db, "2026-10", "2026-12")).toEqual(["2026-10", "2026-12"]);
  });

  it("全期間は、最後のページまで読む", async () => {
    const db = open();
    const all = times(201, (index) => pullRequest(index, `2025-01-01T00:00:${index % 60}0Z`));
    await crawl(db, [honojs({ pullRequests: all })], { period: { all: true } });
    expect(numbersOf(db, "pull_requests")).toHaveLength(201);
    const repositories = findRepositories(db, hono, "").map((found) => ({ ...found, path: "" }));
    expect(coverage(db, repositories).all).toEqual({ from: "", to: "2026-11" });
  });

  it("コミットが1つもないリポジトリも、読み終える", async () => {
    const db = open();
    await crawl(db, [honojs({ issues: [issue(1, at(1))] })]);
    expect(numbersOf(db, "issues")).toEqual([1]);
    expect(missing(db, "2026-11", "2026-11")).toEqual([]);
  });

  it("名前が変わったリポジトリを、渡された名前と今の名前のどちらからも見つける", async () => {
    const db = open();
    const moved = honojs({ oldNames: ["yusukebe/hono"] });
    await crawl(db, [moved], { scope: { target: target({ repositories: ["Yusukebe/Hono"] }) } });
    for (const name of ["yusukebe/hono", "HonoJS/hono"]) {
      const scope = { target: target({ repositories: [name] }) };
      expect(findRepositories(db, scope, "")).toEqual([
        { id: "R_honojs/hono", name: "honojs/hono" },
      ]);
    }
  });

  it("ない名前があれば、読む前に、その名前を表示して止まる", async () => {
    const db = open();
    const scope = { target: target({ repositories: ["honojs/hono", "honojs/none", "hono"] }) };
    const crawling = crawl(db, [honojs({})], { scope });
    await expect(crawling).rejects.toThrow("honojs/none、hono");
    expect(rows(db, "reads")).toEqual([]);
  });
});

// --------------------------------------------------
// 保存する内容
// --------------------------------------------------

describe("保存する内容", () => {
  const repositoryId = { repository_id: "R_honojs/hono" };
  const none = { good: 0, bad: 0 };
  /** PRとIssueを閉じた出来事。 */
  const closed = (login: string, minute: number, changes = {}) =>
    event("ClosedEvent", login, at(minute), { closer: null, ...changes });

  describe("PRとIssue", () => {
    it("PRを、状態によらず、今の状態と閉じた人、行数、文字数、反応の数と一緒に保存する", async () => {
      const db = open();
      await crawl(db, [
        honojs({
          pullRequests: [
            pullRequest(1, at(9), {
              createdAt: at(1),
              title: "題名",
              bodyText: "本文です",
              additions: 30,
              deletions: 5,
              reactions: [
                // 書いた人自身のリアクションは、数に入れない。
                reaction("alice", at(2)),
                reaction("bob", at(2)),
                reaction("carol", at(2), "THUMBS_UP"),
                reaction("dave", at(2), "THUMBS_DOWN"),
              ],
              timelineItems: [closed("bob", 3), closed("carol", 9)],
            }),
            pullRequest(2, at(2), {
              state: "OPEN",
              mergedAt: null,
              closedAt: null,
              mergeCommit: null,
              author: null,
              // 閉じたあとで、開き直された。
              timelineItems: [closed("bob", 1)],
            }),
            pullRequest(3, at(3), { state: "CLOSED", mergedAt: null, mergeCommit: null }),
          ],
        }),
      ]);
      expect(rows(db, "pull_requests")).toEqual([
        {
          ...repositoryId,
          number: 1,
          author_id: id("alice"),
          created_at: at(1),
          state: "MERGED",
          merged_at: at(9),
          merge_commit_oid: "merge-1",
          closed_at: at(9),
          closer_id: id("carol"),
          lines: 35,
          characters: 6,
          good: 2,
          bad: 1,
        },
        expect.objectContaining({
          number: 2,
          author_id: null,
          state: "OPEN",
          merged_at: null,
          merge_commit_oid: null,
          closed_at: null,
          closer_id: null,
        }),
        expect.objectContaining({ number: 3, state: "CLOSED", closed_at: at(3), closer_id: null }),
      ]);
    });

    it("Issueを、閉じた理由と、手で閉じたかと一緒に保存する", async () => {
      const db = open();
      await crawl(db, [
        honojs({
          issues: [
            issue(1, at(9), {
              createdAt: at(1),
              title: "題名",
              bodyText: "本文",
              reactions: [reaction("bob", at(2), "THUMBS_DOWN")],
              timelineItems: [closed("bob", 9)],
            }),
            issue(2, at(2), {
              stateReason: "NOT_PLANNED",
              timelineItems: [closed("bob", 2, { closer: { __typename: "Commit" } })],
            }),
            // プロジェクトの設定で閉じた。
            issue(3, at(3), { timelineItems: [closed("bob", 3, { closer: {} })] }),
            issue(4, at(4), {
              closedAt: null,
              stateReason: "REOPENED",
              timelineItems: [closed("bob", 3, { closer: { __typename: "PullRequest" } })],
            }),
          ],
        }),
      ]);
      expect(rows(db, "issues")).toEqual([
        {
          ...repositoryId,
          number: 1,
          author_id: id("alice"),
          created_at: at(1),
          state: "COMPLETED",
          closed_at: at(9),
          closer_id: id("bob"),
          closed_automatically: 0,
          characters: 4,
          good: 0,
          bad: 1,
        },
        expect.objectContaining({ state: "NOT_PLANNED", closed_automatically: 1 }),
        expect.objectContaining({ state: "COMPLETED", closed_automatically: 0 }),
        expect.objectContaining({
          state: "OPEN",
          closed_at: null,
          closer_id: null,
          closed_automatically: 0,
        }),
      ]);
    });

    it("レビューとコメントを、活動として保存する", async () => {
      const db = open();
      await crawl(db, [
        honojs({
          pullRequests: [
            pullRequest(1, at(9), {
              createdAt: at(1),
              reviews: [text(5, at(2), { bodyText: "良いです" }), text(6, at(3), { author: null })],
              comments: [text(5, at(4), { bodyText: "ありがとう" })],
              reviewThreads: [[text(5, at(5)), text(7, at(6), { author: user("alice") })]],
            }),
          ],
          issues: [issue(2, at(9), { createdAt: at(1), comments: [text(8, at(7))] })],
        }),
      ]);
      const row = (subject: string, kind: string, anchor: string, minute: number) => ({
        ...repositoryId,
        subject,
        kind,
        id: anchor,
        actor_id: id("bob"),
        acted_at: at(minute),
        path: `${subject}#${anchor}`,
        author_id: null,
        subject_created_at: at(1),
        characters: 0,
        ...none,
      });
      expect(activities(db, "review")).toEqual([
        { ...row("pull/1", "review", "pullrequestreview-5", 2), characters: 4 },
        { ...row("pull/1", "review", "pullrequestreview-6", 3), actor_id: null },
      ]);
      expect(activities(db, "comment")).toEqual([
        row("issues/2", "comment", "issuecomment-8", 7),
        row("pull/1", "comment", "discussion_r5", 5),
        { ...row("pull/1", "comment", "discussion_r7", 6), actor_id: id("alice") },
        { ...row("pull/1", "comment", "issuecomment-5", 4), characters: 5 },
      ]);
    });

    it("今付いているラベルと今の担当者ごとに、最後に付けた人だけを保存する", async () => {
      const db = open();
      const label = (name: string, login: string, minute: number) =>
        event("LabeledEvent", login, at(minute), { label: { id: name } });
      const assign = (assignee: string, login: string, minute: number) =>
        event("AssignedEvent", login, at(minute), { assignee: { id: assignee } });
      const items = {
        createdAt: at(1),
        labels: ["bug", "imported"],
        assignedActors: [user("erin")],
        timelineItems: [
          label("bug", "bob", 1),
          label("removed", "bob", 1),
          label("bug", "carol", 2),
          assign("erin", "bob", 3),
          assign("frank", "bob", 3),
          assign("erin", "dave", 4),
        ],
      };
      await crawl(db, [
        honojs({ pullRequests: [pullRequest(1, at(9), items)], issues: [issue(2, at(9), items)] }),
      ]);
      const acted = (subject: string, login: string, minute: number) =>
        expect.objectContaining({
          subject,
          path: subject,
          actor_id: id(login),
          acted_at: at(minute),
          subject_created_at: at(1),
        });
      expect(activities(db, "label")).toEqual([
        acted("issues/2", "carol", 2),
        acted("pull/1", "carol", 2),
      ]);
      expect(activities(db, "assign")).toEqual([
        acted("issues/2", "dave", 4),
        acted("pull/1", "dave", 4),
      ]);
    });

    it("取り消していないレビューの依頼を、相手ごとに、最後の1件だけ保存する", async () => {
      const db = open();
      const request = (reviewer: string | null, login: string, minute: number, removed = false) =>
        event(removed ? "ReviewRequestRemovedEvent" : "ReviewRequestedEvent", login, at(minute), {
          // 見られないチームは、nullになる。
          requestedReviewer: reviewer === null ? null : { id: reviewer },
        });
      const timelineItems = [
        request("erin", "bob", 1),
        request("erin", "carol", 2),
        request("frank", "bob", 3),
        request("frank", "bob", 4, true),
        request("grace", "bob", 5),
        request("grace", "bob", 6, true),
        request("grace", "dave", 7),
        request(null, "erin", 8),
      ];
      await crawl(db, [honojs({ pullRequests: [pullRequest(1, at(9), { timelineItems })] })]);
      const found = activities(db, "assign").map((row) => [row.actor_id, row.acted_at]);
      expect(found.toSorted()).toEqual(
        [
          [id("carol"), at(2)],
          [id("dave"), at(7)],
          [id("erin"), at(8)],
        ].toSorted(),
      );
    });
  });

  it("Discussionを、選ばれた回答と一緒に保存し、回答をコメントに入れない", async () => {
    const db = open();
    const answered = { answerChosenAt: at(9), closed: true, stateReason: "RESOLVED" };
    await crawl(db, [
      honojs({
        discussions: [
          discussion(1, at(1), {
            ...answered,
            title: "題名",
            bodyText: "質問",
            // 書いた人自身の1票を含む。
            upvoteCount: 3,
            reactions: [reaction("bob", at(2)), reaction("bob", at(2), "THUMBS_DOWN")],
            answer: 10,
            comments: [
              text(10, at(3), {
                bodyText: "答え",
                upvoteCount: 5,
                reactions: [reaction("alice", at(4))],
                replies: [text(11, at(5), { author: user("alice") })],
              }),
              // 自動化のアカウントは、自分に投票しない。
              text(12, at(6), { author: user("carol"), upvoteCount: 0 }),
            ],
          }),
          // 返信が選ばれた。
          discussion(2, at(1), {
            ...answered,
            answer: 21,
            comments: [text(20, at(2), { replies: [text(21, at(3), { author: user("dave") })] })],
          }),
          // ほかのリポジトリから移されたものなどは、選ばれた日時が分からない。
          discussion(3, at(1), { answer: 30, comments: [text(30, at(2))] }),
        ],
      }),
    ]);
    const unanswered = {
      answer_id: null,
      answerer_id: null,
      answered_at: null,
      chosen_at: null,
      answer_characters: null,
      answer_good: null,
      answer_bad: null,
    };
    expect(rows(db, "discussions")).toEqual([
      {
        ...repositoryId,
        number: 1,
        author_id: id("alice"),
        created_at: at(1),
        state: "RESOLVED",
        characters: 4,
        good: 3,
        bad: 1,
        answer_id: 10,
        answerer_id: id("bob"),
        answered_at: at(3),
        chosen_at: at(9),
        answer_characters: 2,
        answer_good: 5,
        answer_bad: 0,
      },
      expect.objectContaining({
        number: 2,
        answer_id: 21,
        answerer_id: id("dave"),
        answer_good: 0,
      }),
      expect.objectContaining({ number: 3, state: "OPEN", ...none, ...unanswered }),
    ]);
    expect(activities(db, "comment")).toMatchObject([
      { path: "discussions/1#discussioncomment-11", actor_id: id("alice"), ...none },
      { path: "discussions/1#discussioncomment-12", actor_id: id("carol"), ...none },
      { path: "discussions/2#discussioncomment-20", actor_id: id("bob"), ...none },
      { path: "discussions/3#discussioncomment-30", actor_id: id("bob"), ...none },
    ]);
  });

  it("リアクションを、付けられたものの書いた人と日時と一緒に、1件ずつ保存する", async () => {
    const db = open();
    const by = (login: string) => ({ author: user(login), reactions: [reaction("zoe", at(8))] });
    await crawl(db, [
      honojs({
        pullRequests: [
          pullRequest(1, at(9), {
            ...by("alice"),
            createdAt: at(1),
            reviews: [text(1, at(2), by("bob"))],
            comments: [text(2, at(2), by("carol"))],
            reviewThreads: [[text(3, at(2), by("dave"))]],
          }),
        ],
        issues: [issue(2, at(9), { ...by("alice"), comments: [text(4, at(2), by("bob"))] })],
        discussions: [
          discussion(3, at(1), {
            ...by("alice"),
            answer: 5,
            answerChosenAt: at(9),
            comments: [text(5, at(2), { ...by("bob"), replies: [text(6, at(3), by("carol"))] })],
          }),
        ],
        releases: [release("v1.0.0", at(7), by("dave"))],
        commitComments: [{ ...text(7, at(2), by("erin")), oid: "a", committedDate: at(1) }],
      }),
    ]);
    const found = activities(db, "reaction").map((row) => [
      row.path,
      row.author_id,
      row.subject_created_at,
    ]);
    expect(found.toSorted()).toEqual(
      [
        ["commit/a#commitcomment-7", id("erin"), at(2)],
        ["discussions/3", id("alice"), at(1)],
        ["discussions/3#discussioncomment-5", id("bob"), at(2)],
        ["discussions/3#discussioncomment-6", id("carol"), at(3)],
        ["issues/2", id("alice"), at(9)],
        ["issues/2#issuecomment-4", id("bob"), at(2)],
        ["pull/1", id("alice"), at(1)],
        ["pull/1#discussion_r3", id("dave"), at(2)],
        ["pull/1#issuecomment-2", id("carol"), at(2)],
        ["pull/1#pullrequestreview-1", id("bob"), at(2)],
        ["releases/tag/v1.0.0", id("dave"), at(7)],
      ].toSorted(),
    );
    expect(activities(db, "reaction")).toContainEqual(
      expect.objectContaining({
        subject: "pull/1",
        path: "pull/1",
        actor_id: id("zoe"),
        acted_at: at(8),
        subject_created_at: at(1),
      }),
    );
  });

  it("コミットを、作者の全員と、通ったPRの番号と一緒に保存する", async () => {
    const db = open();
    const many = times(25, (index) => user(`author-${index}`));
    await crawl(db, [
      honojs({
        commits: [
          commit("a", at(7), {
            ...associated("MERGED", "fix", false, 12),
            authoredDate: at(1),
            message: "fix: 直す",
            additions: 3,
            deletions: 4,
            authors: [user("alice"), user("bob"), null],
          }),
          commit("b", at(8), associated("CLOSED")),
          commit("c", at(9), { parents: { totalCount: 2 }, authors: many }),
        ],
      }),
    ]);
    const plain = { lines: 0, characters: 0, pull_request_number: 0 };
    expect(rows(db, "commits")).toEqual([
      {
        ...repositoryId,
        oid: "a",
        committed_at: at(7),
        authored_at: at(1),
        parent_count: 1,
        lines: 7,
        characters: 7,
        pull_request_number: 12,
      },
      {
        ...repositoryId,
        ...plain,
        oid: "b",
        committed_at: at(8),
        authored_at: at(8),
        parent_count: 1,
      },
      {
        ...repositoryId,
        ...plain,
        oid: "c",
        committed_at: at(9),
        authored_at: at(9),
        parent_count: 2,
      },
    ]);
    const authors = (oid: string) =>
      db.prepare("SELECT author_id FROM commit_authors WHERE oid = ?").all(oid).length;
    expect(["a", "b", "c"].map(authors)).toEqual([2, 1, 25]);
  });

  it("リリース、フォーク、コミットへのコメントを、活動として保存する", async () => {
    const db = open();
    await crawl(db, [
      honojs({
        releases: [
          release("@hono/node@1.0.0", at(2), {
            createdAt: at(1),
            name: "名前",
            description: "説明です",
            reactions: [reaction("bob", at(3))],
          }),
          release("draft", at(3), { isDraft: true, publishedAt: null }),
        ],
        forks: [
          [user("bob"), at(4)],
          [user("org", "Organization"), at(5)],
        ],
        commitComments: [{ ...text(7, at(6)), oid: "abc", committedDate: at(1) }],
      }),
    ]);
    const plain = { author_id: null, subject_created_at: null, characters: 0, ...none };
    const tag = "releases/tag/%40hono/node%401.0.0";
    expect(activities(db, "release")).toEqual([
      {
        ...repositoryId,
        ...plain,
        subject: tag,
        kind: "release",
        id: "",
        actor_id: id("alice"),
        acted_at: at(2),
        path: tag,
        characters: 6,
        good: 1,
      },
    ]);
    expect(activities(db, "fork")).toMatchObject([
      { ...plain, subject: "", path: "forks", actor_id: id("bob"), acted_at: at(4) },
      { ...plain, subject: "", path: "forks", actor_id: id("org"), acted_at: at(5) },
    ]);
    expect(activities(db, "comment")).toMatchObject([
      {
        subject: "commit/abc",
        id: "commitcomment-7",
        path: "commit/abc#commitcomment-7",
        actor_id: id("bob"),
        acted_at: at(6),
        subject_created_at: at(1),
      },
    ]);
  });

  it("スターを付けた人の一覧が見られれば、保存する", async () => {
    const db = open();
    await crawl(db, [honojs({ stargazers: [[user("bob"), at(1)]] })]);
    expect(activities(db, "star")).toMatchObject([
      { subject: "", path: "stargazers", actor_id: id("bob"), acted_at: at(1) },
    ]);
    expect(console.log).not.toHaveBeenCalledWith(expect.stringContaining("スター"));
  });

  it("スターがあるのに一覧が空なら、最後に1回だけ、リポジトリの数を表示する", async () => {
    const names = ["a/one", "a/two", "a/none"];
    const repositories = names.map((name) =>
      repository(name, {
        stargazerCount: name === "a/none" ? 0 : 5,
        issues: times(30, (index) => issue(index, at(index))),
      }),
    );
    await crawl(open(), repositories, { scope: { target: target({ repositories: names }) } });
    const messages = vi.mocked(console.log).mock.calls.filter(([line]) => /スター/.test(line));
    expect(messages).toEqual([[expect.stringContaining("2件")]]);
  });

  it("ウォッチしている人を、読むたびに、今の全員に入れ替える", async () => {
    const db = open();
    const watchers = times(250, (index) => user(`watcher-${index}`));
    await crawl(db, [honojs({ watchers })]);
    expect(activities(db, "watch")).toHaveLength(250);
    expect(activities(db, "watch")[0]).toMatchObject({
      subject: "",
      path: "watchers",
      acted_at: null,
    });

    await crawl(db, [honojs({ watchers: [user("new"), ...watchers.slice(0, 9)] })], {
      now: "2026-12-20T00:00:00.000Z",
      refreshBefore: "2026-12-15T00:00:00.000Z",
    });
    expect(activities(db, "watch")).toHaveLength(10);
  });
});

// --------------------------------------------------
// 件の中の続き
// --------------------------------------------------

describe("件の中の続きの取得", () => {
  const texts = (count: number, make: (index: number) => Parameters<typeof text>[2] = () => ({})) =>
    times(count, (index) => text(index, at(index), make(index)));
  /** レビュー、コメント、出来事、リアクション、返信が、どれも1回では読めないリポジトリ。 */
  const long = () =>
    honojs({
      pullRequests: [
        pullRequest(1, at(1), {
          reviews: texts(230),
          comments: texts(45, () => ({ reactions: [reaction("zoe", at(1))] })),
          reviewThreads: times(35, (index) => [
            text(index, at(index)),
            text(index + 100, at(index)),
          ]),
          labels: ["last"],
          timelineItems: times(160, (index) =>
            event("LabeledEvent", "bob", at(index), {
              label: { id: index === 160 ? "last" : "x" },
            }),
          ),
        }),
      ],
      issues: [
        issue(2, at(1), {
          reactions: times(120, (index) => reaction(`fan-${index}`, at(index))),
        }),
      ],
      discussions: [
        discussion(3, at(1), { comments: texts(40, () => ({ replies: [text(500, at(1))] })) }),
      ],
    });

  it("1回で読めなかったものを、IDを並べてまとめて読む", async () => {
    const db = open();
    const requests = await crawl(db, [long()]);
    expect(activities(db, "review")).toHaveLength(230);
    expect(idsOf(db, "label")).toHaveLength(1);
    expect(activities(db, "reaction")).toHaveLength(45 + 120);
    const counts = db
      .prepare(
        "SELECT subject, COUNT(*) AS count FROM activities WHERE kind = 'comment' GROUP BY subject",
      )
      .all();
    expect(counts).toEqual([
      { subject: "discussions/3", count: 41 },
      { subject: "pull/1", count: 45 + 70 },
    ]);
    expect(restsOf(requests).length).toBeLessThan(6);
  });

  it("数が0の一覧と、期間より前に更新されたものの続きは、読まない", async () => {
    const old = issue(1, "2026-10-01T00:00:00Z", { reactions: [reaction("bob", at(1))] });
    const requests = await crawl(open(), [
      honojs({ issues: [old, issue(2, at(2))], pullRequests: [pullRequest(3, at(3))] }),
    ]);
    expect(restsOf(requests)).toEqual([]);
  });

  it("続きが重すぎれば、数を減らして読む", async () => {
    const [db, expected] = [open(), open()];
    await crawl(expected, [long()]);
    await crawl(db, [long()], {
      beforeReply: ({ operation, query }) => {
        if (operation === "Rest" && query.split("node(").length > 21) {
          return new Response("<html>", { status: 502 });
        }
      },
    });
    expect(contentsOf(db)).toEqual(contentsOf(expected));
  });

  it("続きを読み終える前に止めたら、そのページを保存せず、次に読み直す", async () => {
    const [db, expected] = [open(), open()];
    await crawl(expected, [long()]);
    await crawl(db, [long()], { limit: 3 });
    expect(contentsOf(db)).toEqual([]);
    await crawl(db, [long()]);
    expect(contentsOf(db)).toEqual(contentsOf(expected));
  });

  it("続きを読む間に消えたコメントがあっても、残りを保存する", async () => {
    const db = open();
    const comments = times(2, (index) =>
      text(index, at(index), { reactions: [reaction("zoe", at(1))] }),
    );
    const source = honojs({ issues: [issue(1, at(1), { comments })] });
    await crawl(db, [source], {
      beforeReply: ({ operation }) => {
        if (operation === "Rest") source.issues[0]!.comments = comments.slice(1);
      },
    });
    expect(activities(db, "reaction")).toHaveLength(1);
  });
});

// --------------------------------------------------
// 翻訳のパス
// --------------------------------------------------

describe("翻訳のパスの取得", () => {
  const docsWith = (pullRequests: FakeRepository["pullRequests"]) =>
    repository("vuejs-translations/docs-ja", { pullRequests, commits: [commit("a", at(1))] });
  const pathScope = (path: string) => ({
    target: target({ translations: [{ repository: "vuejs-translations/docs-ja", path }] }),
  });

  it("マージされたPRのうち、パスのファイルを変えたものだけを保存する", async () => {
    const db = open();
    const docs = docsWith([
      pullRequest(1, at(1), { files: ["package.json", "src/guide/index.md"] }),
      pullRequest(2, at(2), { files: ["src-old/index.md", "docs/src/index.md"] }),
      pullRequest(3, "2026-10-05T00:00:00Z"),
      pullRequest(4, at(4), { state: "OPEN", mergedAt: null, closedAt: null }),
    ]);
    await crawl(db, [docs], { scope: pathScope("src") });
    expect(rows(db, "path_pull_requests")).toEqual([
      { repository_id: docs.id, path: "src", number: 1 },
    ]);
    expect(numbersOf(db, "pull_requests")).toEqual([1]);
    expect(rows(db, "commits")).toEqual([]);
    expect(coverage(db, [{ id: docs.id, path: "src" }]).missing("2026-11", "2026-11")).toEqual([]);
    expect(coverage(db, [{ id: docs.id, path: "" }]).missing("2026-11", "2026-11")).toHaveLength(1);
  });

  it("パスには、ファイル、末尾に/のあるフォルダ、リポジトリの全体も書ける", async () => {
    const docs = docsWith([
      pullRequest(1, at(1), { files: ["src/index.md"] }),
      pullRequest(2, at(2), { files: ["src/guide.md"] }),
      pullRequest(3, at(3), { files: [".github/ci.yml"] }),
    ]);
    const found = async (path: string) => {
      const db = open();
      await crawl(db, [docs], { scope: pathScope(path) });
      return numbersOf(db, "path_pull_requests");
    };
    expect(await found("src/index.md")).toEqual([1]);
    expect(await found("src/")).toEqual([1, 2]);
    expect(await found(".")).toEqual([1, 2, 3]);
  });

  it("変えたファイルが100件を超えるPRは、パスのファイルが見つかるまで続きを読む", async () => {
    const db = open();
    const others = times(150, (index) => `.github/${index}.yml`);
    const docs = docsWith([
      pullRequest(1, at(1), { files: [...others, "src/index.md", ...others] }),
      pullRequest(2, at(2), { files: others }),
    ]);
    const requests = await crawl(db, [docs], { scope: pathScope("src") });
    expect(numbersOf(db, "path_pull_requests")).toEqual([1]);
    expect(restsOf(requests)).toHaveLength(1);
  });

  it("リポジトリの全体も読んでいれば、そのPRの中身を変えない", async () => {
    const docs = docsWith([
      pullRequest(1, at(1), {
        additions: 3,
        reactions: [reaction("bob", at(2))],
        comments: [text(1, at(2))],
        timelineItems: [event("ClosedEvent", "carol", at(1))],
      }),
    ]);
    const scopeOf = (repositories: string[]) => ({
      target: target({ ...pathScope("src").target, repositories }),
    });
    const [db, whole] = [open(), open()];
    await crawl(whole, [docs], {
      scope: { target: target({ repositories: [docs.nameWithOwner] }) },
    });
    await crawl(db, [docs], { scope: scopeOf([docs.nameWithOwner]) });
    await crawl(db, [docs], {
      scope: pathScope("src"),
      refreshBefore: "2026-12-06T00:00:00.000Z",
      now: "2026-12-07T00:00:00.000Z",
    });
    for (const table of ["pull_requests", "activities"]) {
      expect(rows(db, table)).toEqual(rows(whole, table));
    }
  });

  it("読んでいる間に更新されて先頭へ移ったPRも、保存する", async () => {
    const db = open();
    const docs = docsWith(times(120, (index) => pullRequest(index, at(index))));
    await crawl(db, [docs], {
      scope: pathScope("src"),
      beforeReply: ({ operation }, count) => {
        // 2ページ目の先頭になるはずのPRが、更新される。
        if (operation === "RepositoryPage" && count === 3) {
          docs.pullRequests[109]!.updatedAt = "2026-12-05T00:00:01Z";
        }
      },
    });
    expect(numbersOf(db, "path_pull_requests")).toHaveLength(120);
  });
});

// --------------------------------------------------
// 続きの取得
// --------------------------------------------------

describe("続きの取得", () => {
  it("足りている期間は、読まない", async () => {
    const db = open();
    await crawl(db, [honojs({})]);
    expect(pagesOf(await crawl(db, [honojs({})]))).toEqual([]);
  });

  it("読み直しでは、前に読んだあとに更新された分だけを読む", async () => {
    const db = open();
    const before = times(120, (index) => pullRequest(index, at(index)));
    await crawl(db, [honojs({ pullRequests: before })]);

    const updatedAt = "2026-12-10T00:00:00Z";
    const reviewed = pullRequest(1, at(1), { updatedAt, reviews: [text(1, updatedAt)] });
    const after = honojs({ pullRequests: [reviewed, ...before.slice(1)] });
    const options = { now: "2026-12-20T00:00:00.000Z", refreshBefore: "2026-12-15T00:00:00.000Z" };
    expect(pagesOf(await crawl(db, [after], options))).toHaveLength(1);
    expect(activities(db, "review")).toHaveLength(1);
    expect(pagesOf(await crawl(db, [after], options))).toEqual([]);
  });

  it("読み直した件の活動は、すべて入れ替え、外されたラベルと消されたコメントを残さない", async () => {
    const db = open();
    const label = (name: string) => event("LabeledEvent", "bob", at(1), { label: { id: name } });
    const items = {
      labels: ["kept", "removed"],
      timelineItems: [label("kept"), label("removed")],
      comments: [text(1, at(1), { reactions: [reaction("bob", at(1))] }), text(2, at(2))],
    };
    await crawl(db, [honojs({ issues: [issue(1, at(3), items), issue(2, at(3), items)] })]);

    const changed = issue(1, at(3), {
      ...items,
      updatedAt: "2026-12-10T00:00:00Z",
      labels: ["kept"],
      comments: [text(2, at(2), { bodyText: "直した" })],
    });
    await crawl(db, [honojs({ issues: [changed] })], {
      now: "2026-12-20T00:00:00.000Z",
      refreshBefore: "2026-12-15T00:00:00.000Z",
    });
    const counts = db
      .prepare("SELECT subject, kind, COUNT(*) AS count FROM activities GROUP BY subject, kind")
      .all();
    expect(counts).toEqual([
      { subject: "issues/1", kind: "comment", count: 1 },
      { subject: "issues/1", kind: "label", count: 1 },
      { subject: "issues/2", kind: "comment", count: 2 },
      { subject: "issues/2", kind: "label", count: 2 },
      { subject: "issues/2", kind: "reaction", count: 1 },
    ]);
  });

  it("リリース、フォーク、スター、コミットへのコメントは、前に読んだ時点まで読み、前の分を残す", async () => {
    const db = open();
    const old = "2025-09-01T00:00:00Z";
    const source = (count: number, make: (index: number) => string) => {
      const dates = times(count, make);
      return {
        releases: dates.map((date, index) => release(`v${index}-${date}`, date)),
        forks: dates.map((date, index): [ReturnType<typeof user>, string] => [
          user(`${index}-${date}`),
          date,
        ]),
        stargazers: dates.map((date, index): [ReturnType<typeof user>, string] => [
          user(`${index}-${date}`),
          date,
        ]),
        commitComments: dates.map((date, index) => ({
          ...text(index + Date.parse(date) / 1000, date),
          oid: "a",
          committedDate: old,
        })),
      };
    };
    const counts = () =>
      ["release", "fork", "star", "comment"].map((kind) => activities(db, kind).length);
    const [before, november] = [source(300, () => old), source(30, at)];
    const merge = (...parts: (typeof before)[]) =>
      honojs({
        releases: parts.flatMap(({ releases }) => releases),
        // 偽のフォークの番号を変えないように、古い順に並べる。
        forks: parts.flatMap(({ forks }) => forks),
        stargazers: parts.flatMap(({ stargazers }) => stargazers),
        commitComments: parts.flatMap(({ commitComments }) => commitComments),
      });
    await crawl(db, [merge(before, november)]);
    expect(counts()).toEqual([30, 30, 30, 30]);

    const december = source(5, (index) => `2026-12-1${index}T00:00:00Z`);
    const requests = await crawl(db, [merge(december)], {
      period: month("2026-12"),
      now: "2027-01-05T00:00:00.000Z",
    });
    expect(pagesOf(requests)).toHaveLength(1);
    expect(counts()).toEqual([35, 35, 35, 35]);
  });

  it("作ってから時間がたって公開されたリリースも読む", async () => {
    const db = open();
    const releases = [
      release("late", at(1), { createdAt: "2026-02-10T00:00:00Z" }),
      ...times(3, (index) => release(`v${index}`, `2026-10-2${index}T00:00:00Z`)),
    ];
    await crawl(db, [honojs({ releases })]);
    expect(activities(db, "release").map((row) => row.subject)).toContain("releases/tag/late");
  });

  it("次の月は、前に読んだ時点からの分だけを読み、間の月も足りる", async () => {
    const db = open();
    const before = times(120, (index) => pullRequest(index, at(index)));
    await crawl(db, [honojs({ pullRequests: before })]);

    const late = commit("late", "2026-11-28T00:00:00Z");
    const after = honojs({
      pullRequests: [...before, pullRequest(121, "2027-01-02T00:00:00Z")],
      commits: [late],
    });
    const requests = await crawl(db, [after], {
      period: month("2027-01"),
      now: "2027-02-03T00:00:00.000Z",
    });
    expect(pagesOf(requests)).toHaveLength(1);
    expect(numbersOf(db, "pull_requests")).toHaveLength(121);
    // 前に読んだあとでpushされた、日付の古いコミット。
    expect(rows(db, "commits")).toHaveLength(1);
    expect(missing(db, "2026-10", "2027-02")).toEqual(["2026-10", "2027-02"]);
  });

  it("前に読んだ月より古い月を指定すると、その月から読み直す", async () => {
    const db = open();
    const pullRequests = [pullRequest(1, "2026-09-05T00:00:00Z"), pullRequest(2, at(1))];
    await crawl(db, [honojs({ pullRequests })]);
    await crawl(db, [honojs({ pullRequests })], { period: month("2026-09") });
    expect(numbersOf(db, "pull_requests")).toEqual([1, 2]);
    expect(missing(db, "2026-09", "2026-11")).toEqual([]);
  });

  it("完了から見送りに変わったIssueと、開き直されたIssueの状態を直す", async () => {
    const db = open();
    await crawl(db, [honojs({ issues: times(3, (index) => issue(index, at(index))) })]);
    const updatedAt = "2026-12-06T00:00:00Z";
    const issues = [
      issue(1, updatedAt, { stateReason: "NOT_PLANNED" }),
      issue(2, at(2), { updatedAt, closedAt: null, stateReason: "REOPENED" }),
      issue(3, at(3)),
    ];
    await crawl(db, [honojs({ issues })], {
      period: month("2026-12"),
      now: "2027-01-05T00:00:00.000Z",
    });
    expect(rows(db, "issues")).toMatchObject([
      { state: "NOT_PLANNED", closed_at: updatedAt },
      { state: "OPEN", closed_at: null },
      { state: "COMPLETED", closed_at: at(3) },
    ]);
  });

  it("途中で止めて動かし直すと、保存したページを読まずに、同じ中身になる", async () => {
    const source = honojs({
      pullRequests: times(300, (index) => pullRequest(index, at(index))),
      issues: times(170, (index) => issue(1000 + index, at(index), { comments: [text(1, at(1))] })),
      commits: times(400, (index) => commit(`oid-${index}`, at(index))),
      forks: times(150, (index) => [user(`fork-${index}`), at(index)]),
      watchers: times(150, (index) => user(`watcher-${index}`)),
    });
    const whole = open();
    const expected = pagesOf(await crawl(whole, [source])).length;

    const db = open();
    let count = 0;
    for (let run = 0; run < 20; run++) {
      count += pagesOf(await crawl(db, [source], { limit: 6 })).length;
    }
    expect(contentsOf(db)).toEqual(contentsOf(whole));
    expect(missing(db, "2026-11", "2026-11")).toEqual([]);
    // 1回に読む件数は、動かし直すたびに、小さいほうへ戻る。
    expect(count).toBeLessThan(expected * 2);
  });

  it("いつも誰かが書き込んでいるDiscussionがあっても、読み終える", async () => {
    const db = open();
    const discussions = times(30, (index) => discussion(index, at(index)));
    const source = honojs({ discussions });
    let elapsed = 0;
    const requests = await crawl(db, [source], {
      elapsed: () => elapsed,
      limit: 100,
      beforeReply: () => {
        elapsed += 5000;
        discussions[0]!.updatedAt = new Date(Date.parse("2026-12-05T00:00:00Z") + elapsed)
          .toISOString()
          .replace(".000", "");
      },
    });
    expect(pagesOf(requests).length).toBeLessThan(10);
    expect(missing(db, "2026-11", "2026-11")).toEqual([]);
  });

  it("月をまたいで動かし直すと、残りを読んだあとに、足りない分も読む", async () => {
    const db = open();
    const pullRequests = times(120, (index) => pullRequest(index, at(index)));
    const now = "2026-11-20T00:00:00.000Z";
    await crawl(db, [honojs({ pullRequests })], { period: month("2026-10"), now, limit: 2 });
    pullRequests.push(pullRequest(121, "2026-11-25T00:00:00Z"));
    await crawl(db, [honojs({ pullRequests })]);
    expect(numbersOf(db, "pull_requests")).toHaveLength(121);
    expect(missing(db, "2026-10", "2026-11")).toEqual([]);
  });

  it("読んでいる間に更新されて先頭へ移ったPRも、保存する", async () => {
    const db = open();
    const pullRequests = times(120, (index) => pullRequest(index, at(index)));
    const source = honojs({ pullRequests });
    await crawl(db, [source], {
      beforeReply: ({ operation }, count) => {
        // 2ページ目の先頭になるはずのPRが、更新される。
        if (operation === "RepositoryPage" && count === 3) {
          source.pullRequests[109]!.updatedAt = "2026-12-05T00:00:01Z";
        }
      },
    });
    expect(numbersOf(db, "pull_requests")).toHaveLength(120);
  });
});

// --------------------------------------------------
// 重い応答と失敗
// --------------------------------------------------

describe("重い応答と失敗", () => {
  const badGateway = () => new Response("<html>", { status: 502 });

  describe("コミットに関連するPRを読むと、時間切れになるリポジトリ", () => {
    const merged = associated("MERGED");
    const directOids = (db: DatabaseSync) =>
      db
        .prepare("SELECT oid FROM commits WHERE pull_request_number = 0 ORDER BY oid")
        .all()
        .map(({ oid }) => oid);
    const isTooHeavy: Parameters<typeof fakeGithub>[1] = ({ variables }) => {
      if (variables.associated && variables.commits) return badGateway();
    };
    // oid-1から120はPRのマージでできたコミット、121から240はPRの中のコミット、241から250は直接のコミット。
    const source = honojs({
      pullRequests: times(120, (index) =>
        pullRequest(index, at(index), { mergeCommit: { oid: `oid-${index}` } }),
      ),
      commits: times(250, (index) => commit(`oid-${index}`, at(index), index <= 240 ? merged : {})),
    });
    const askedOids = (requests: Requests) =>
      requests
        .filter(({ operation }) => operation === "MergedCommits")
        .flatMap(({ query }) => [...query.matchAll(/oid: "(.+?)"/g)].map(([, oid]) => oid!));

    it("マージでできたコミットを除いた残りだけを調べ、一緒に読んだときと同じ中身にする", async () => {
      const [db, expected] = [open(), open()];
      const requests = await crawl(db, [source], { beforeReply: isTooHeavy });
      await crawl(expected, [source]);
      expect(contentsOf(db)).toEqual(contentsOf(expected));
      expect(askedOids(requests).toSorted()).toEqual(
        times(130, (index) => `oid-${120 + index}`).toSorted(),
      );
      expect(pagesOf(requests).length).toBeLessThan(12);
    });

    it("期間を広げる取得を途中で止めても、前に調べた結果を残す", async () => {
      const db = open();
      await crawl(db, [source], { beforeReply: isTooHeavy });
      const november = rows(db, "commits");
      await crawl(db, [source], {
        period: month("2026-10", "2026-11"),
        beforeReply: isTooHeavy,
        limit: 4,
      });
      expect(missing(db, "2026-10", "2026-11")).toEqual(["2026-10"]);
      expect(rows(db, "commits")).toEqual(november);
    });

    it("既定のブランチから別のブランチへ出したPRだけを通ったコミットは、直接のコミットとする", async () => {
      const commits = [
        commit("released", at(1), associated("MERGED", "dev")),
        commit("from-fork", at(2), associated("MERGED", "dev", true)),
        commit("from-branch", at(3), associated("MERGED", "fix")),
      ];
      for (const beforeReply of [undefined, isTooHeavy]) {
        const db = open();
        await crawl(db, [honojs({ defaultBranch: "dev", commits })], { beforeReply });
        expect(directOids(db)).toEqual(["released"]);
      }
    });

    it("関連するPRから分からなくても、PRのマージでできたコミットは、PRを通ったものとする", async () => {
      const pullRequests = times(2, (index) =>
        pullRequest(index, at(index), { mergeCommit: { oid: `oid-${index}` } }),
      );
      const commits = [
        // 作成者のアカウントが消えたPRは、関連するPRに出ない。
        commit("oid-1", at(1)),
        // devからmasterへまとめて入れたコミットを、devへ戻したもの。
        commit("oid-2", at(2), associated("MERGED", "dev")),
        commit("direct", at(3)),
      ];
      for (const beforeReply of [undefined, isTooHeavy]) {
        const db = open();
        await crawl(db, [honojs({ defaultBranch: "dev", pullRequests, commits })], { beforeReply });
        expect(directOids(db)).toEqual(["direct"]);
        expect(rows(db, "commits")).toContainEqual(
          expect.objectContaining({ oid: "oid-2", pull_request_number: 2 }),
        );
      }
    });

    it("点を付けないコミットは、調べない", async () => {
      const commits = [
        commit("merge", at(1), { parents: { totalCount: 2 } }),
        commit("unknown", at(2), { authors: [null] }),
        commit("direct", at(3)),
      ];
      const requests = await crawl(open(), [honojs({ commits })], { beforeReply: isTooHeavy });
      expect(askedOids(requests)).toEqual(["direct"]);
    });

    it("時間切れにならなくても、遅ければ後から調べる", async () => {
      let elapsed = 0;
      const requests = await crawl(open(), [source], {
        elapsed: () => elapsed,
        beforeReply: ({ variables }) => {
          if (variables.associated && variables.commits) elapsed += 5000;
        },
      });
      const together = requests.filter(
        ({ variables }) => variables.associated && variables.commits,
      );
      expect(together).toHaveLength(1);
    });

    it("調べ終える前に止めたら、足りているとみなさず、残りだけを調べる", async () => {
      const db = open();
      const requests = await crawl(db, [source], { beforeReply: isTooHeavy });
      const stopped = open();
      await crawl(stopped, [source], { beforeReply: isTooHeavy, limit: requests.length - 1 });
      expect(missing(stopped, "2026-11", "2026-11")).toEqual(["2026-11"]);

      const rest = await crawl(stopped, [source], { beforeReply: isTooHeavy });
      expect(askedOids(rest).length).toBeLessThan(130);
      expect(missing(stopped, "2026-11", "2026-11")).toEqual([]);
      expect(contentsOf(stopped)).toEqual(contentsOf(db));
    });
  });

  it("時間切れになったら、読める件数まで減らして、抜けなく読む", async () => {
    const db = open();
    const commits = times(130, (index) => commit(`oid-${index}`, at(index)));
    const requests = await crawl(db, [honojs({ commits })], {
      beforeReply: ({ variables }) => {
        if (variables.size > 20) return badGateway();
      },
    });
    expect(rows(db, "commits")).toHaveLength(130);
    expect(pagesOf(requests).length).toBeLessThan(25);
  });

  it("時間がかかっている間は件数を増やさず、時間切れを繰り返さない", async () => {
    const db = open();
    const commits = times(600, (index) => commit(`oid-${index}`, at(index)));
    let elapsed = 0;
    let failures = 0;
    await crawl(db, [honojs({ commits })], {
      elapsed: () => elapsed,
      beforeReply: ({ operation, variables: { size } }) => {
        if (operation !== "RepositoryPage") return;
        elapsed += Math.min(size * 300, 10_000);
        if (size * 300 < 10_000) return;
        failures++;
        return badGateway();
      },
    });
    expect(rows(db, "commits")).toHaveLength(600);
    expect(failures).toBeLessThan(3);
  });

  it("1件ずつでも読めないリポジトリだけを飛ばし、その名前を表示する", async () => {
    const db = open();
    const names = ["honojs/hono", "honojs/broken", "honojs/node-server"];
    const scope = { target: target({ repositories: names }) };
    const crawling = crawl(
      db,
      names.map((name) => repository(name, { issues: [issue(1, at(1))] })),
      {
        scope,
        beforeReply: ({ variables }) => {
          if (variables.id === "R_honojs/broken") return badGateway();
        },
      },
    );
    await expect(crawling).rejects.toThrow("honojs/broken");
    expect(rows(db, "issues")).toHaveLength(2);
  });
});

// --------------------------------------------------
// スター数の一覧
// --------------------------------------------------

describe("スター数の一覧の取得", () => {
  const scope: RepositoryScope = { minStars: 100 };
  const namesOf = (db: DatabaseSync, minStars = 100) =>
    findRepositories(db, { minStars }, "").map(({ name }) => name);

  it("指定した数以上のリポジトリを読む", async () => {
    const db = open();
    const requests = await crawl(
      db,
      [
        repository("a/few", { stargazerCount: 99 }),
        repository("b/some", { stargazerCount: 100, issues: [issue(1, at(1))] }),
        repository("c/many", { stargazerCount: 5000, createdAt: "2015-02-01T00:00:00Z" }),
      ],
      { scope },
    );
    const read = pagesOf(requests).map(({ variables }) => variables.id);
    expect(read.toSorted()).toEqual(["R_b/some", "R_c/many"]);
    expect(rows(db, "issues")).toHaveLength(1);
    expect(missing(db, "2026-11", "2026-11", scope)).toEqual([]);
    expect(namesOf(db)).toEqual(["c/many", "b/some"]);
    expect(namesOf(db, 1000)).toEqual(["c/many"]);
  });

  it("スター数の多いリポジトリから読む", async () => {
    const db = open();
    const repositories = times(20, (index) =>
      repository(`a/${index}`, { stargazerCount: 100 + index }),
    );
    // 一覧の月の数と、同時に読む4つの分だけ、通信する。
    const limit = monthsBetween("2007-10", "2026-12").length + 4;
    const requests = await crawl(db, repositories, { scope, limit });
    const read = pagesOf(requests).map(({ variables }) => variables.id);
    expect(read.toSorted()).toEqual(["R_a/17", "R_a/18", "R_a/19", "R_a/20"]);
  });

  it("1か月に1,000件を超えたら、日付を分けて、すべてを一覧に入れる", async () => {
    const db = open();
    const repositories = times(2500, (index) =>
      repository(`a/${index}`, {
        createdAt: `2020-04-${String((index % 30) + 1).padStart(2, "0")}T12:00:00Z`,
        pushedAt: "2020-05-01T00:00:00Z",
      }),
    );
    await crawl(db, repositories, { scope });
    expect(namesOf(db)).toHaveLength(2500);
  });

  it("期間に動きのないリポジトリは、中身を読まずに、読み終えたものとする", async () => {
    const db = open();
    const quiet = { pushedAt: "2026-10-01T00:00:00Z" };
    const requests = await crawl(
      db,
      [
        repository("a/quiet", { ...quiet, issues: [issue(1, "2026-10-02T00:00:00Z")] }),
        repository("a/pushed"),
        repository("a/closed", { ...quiet, issues: [issue(2, at(2))] }),
        repository("a/discussed", { ...quiet, discussions: [discussion(3, at(3))] }),
        repository("a/reviewed", {
          ...quiet,
          pullRequests: [pullRequest(4, "2026-10-02T00:00:00Z", { updatedAt: at(4) })],
        }),
      ],
      { scope },
    );
    const read = pagesOf(requests).map(({ variables }) => variables.id);
    expect(read.toSorted()).toEqual(["R_a/closed", "R_a/discussed", "R_a/pushed", "R_a/reviewed"]);
    expect(missing(db, "2026-10", "2026-11", scope)).toEqual(["2026-10"]);
  });

  it("読み直しでは、一覧と、動きのあったリポジトリだけを読む", async () => {
    const db = open();
    const quiet = repository("a/quiet", { issues: [issue(1, at(1))] });
    const active = repository("a/active", { issues: [issue(2, at(2))] });
    await crawl(db, [quiet, active], { scope });

    active.pushedAt = "2026-12-10T00:00:00Z";
    const options = {
      scope,
      now: "2026-12-20T00:00:00.000Z",
      refreshBefore: "2026-12-15T00:00:00.000Z",
    };
    const requests = await crawl(db, [quiet, active], options);
    expect(pagesOf(requests).map(({ variables }) => variables.id)).toEqual(["R_a/active"]);
    expect(await crawl(db, [quiet, active], options)).toEqual([]);
  });

  it("次の月は一覧を読み直し、外れたものを対象から外して、データは残す", async () => {
    const db = open();
    const kept = repository("a/kept", { issues: [issue(1, at(1))] });
    const fewer = repository("a/fewer", { issues: [issue(2, at(2))] });
    await crawl(db, [kept, fewer], { scope });
    expect(namesOf(db)).toHaveLength(2);

    fewer.stargazerCount = 99;
    await crawl(db, [kept, fewer], {
      scope,
      period: month("2026-12"),
      now: "2027-01-05T00:00:00.000Z",
    });
    expect(namesOf(db)).toEqual(["a/kept"]);
    expect(rows(db, "issues")).toHaveLength(2);
    expect(missing(db, "2026-11", "2026-12", scope)).toEqual([]);
  });

  it("一覧を読んだあとで消えたリポジトリを、対象から外す", async () => {
    const db = open();
    const repositories = [repository("a/gone"), repository("a/kept")];
    await crawl(db, repositories, {
      scope,
      beforeReply: ({ operation }) => {
        if (operation === "RepositoryPage" && repositories.length === 2) repositories.shift();
      },
    });
    expect(namesOf(db)).toEqual(["a/kept"]);
    expect(missing(db, "2026-11", "2026-11", scope)).toEqual([]);
  });

  it("見られないリポジトリを除き、残りを最後まで読む", async () => {
    const db = open();
    const repositories = ["a/listed", "b/blocked", "c/later"].map((name) =>
      repository(name, { issues: [issue(1, at(1))] }),
    );
    repositories[1]!.blocked = true;
    await crawl(db, repositories, {
      scope,
      beforeReply: ({ operation }) => {
        // 一覧を読んだあとで、見られなくなる。
        if (operation === "RepositoryPage") repositories[2]!.blocked = true;
      },
    });
    expect(namesOf(db)).toEqual(["a/listed"]);
    expect(missing(db, "2026-11", "2026-11", scope)).toEqual([]);
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("一覧に入れませんでした: 1件"),
    );
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("c/later"));
  });

  it("一覧を最後まで読んでいなければ、評価で、取得のコマンドを表示する", async () => {
    const db = open();
    await crawl(db, [repository("a/kept")], { scope, limit: 10 });
    expect(() => findRepositories(db, scope, "取得のコマンド")).toThrow("取得のコマンド");
  });

  it("少ないスター数の一覧があれば、多いスター数の評価に使う", async () => {
    const db = open();
    await crawl(db, [repository("a/kept", { stargazerCount: 2000 })], { scope });
    expect(namesOf(db, 1000)).toEqual(["a/kept"]);
    expect(() => namesOf(db, 50)).toThrow("--min-stars 50");
  });
});
