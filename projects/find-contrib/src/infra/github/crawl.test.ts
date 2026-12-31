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
  fakeGithub,
  type FakeRepository,
  issue,
  pullRequest,
  repository,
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

const pagesOf = (requests: Awaited<ReturnType<typeof crawl>>) =>
  requests.filter(({ operation }) => operation === "RepositoryPage");

const rows = (db: DatabaseSync, table: string) => db.prepare(`SELECT * FROM ${table}`).all();
const numbersOf = (db: DatabaseSync, table: string) =>
  db
    .prepare(`SELECT number FROM ${table} ORDER BY number`)
    .all()
    .map(({ number }) => number as number);

/** 取得した中身を、すべて返す。 */
const contentsOf = (db: DatabaseSync) =>
  [
    "pull_requests",
    "reviews",
    "issues",
    "discussion_answers",
    "commits",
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
  it("使う項目だけを保存する", async () => {
    const db = open();
    await crawl(db, [
      honojs({
        pullRequests: [
          pullRequest(1, at(1), { reviewers: [user("bob"), user("bob"), user("carol"), null] }),
          pullRequest(2, at(2), { author: user("renovate", "Bot") }),
          pullRequest(3, at(3), { author: null }),
        ],
        issues: [issue(4, at(4)), issue(5, at(5), { stateReason: "NOT_PLANNED" })],
        discussions: [discussion(6, at(6))],
        commits: [
          commit("a", at(7), associated("MERGED")),
          commit("b", at(8), associated("CLOSED")),
          commit("c", at(9), { parents: { totalCount: 2 }, author: { user: null } }),
        ],
      }),
    ]);

    const repositoryId = { repository_id: "R_honojs/hono" };
    const alice = id("alice");
    expect(rows(db, "pull_requests")).toEqual(
      [
        [1, alice, at(1), "merge-1"],
        [2, id("renovate"), at(2), "merge-2"],
        [3, null, at(3), "merge-3"],
      ].map(([number, author_id, merged_at, merge_commit_oid]) => ({
        ...repositoryId,
        number,
        author_id,
        merged_at,
        merge_commit_oid,
      })),
    );
    expect(rows(db, "reviews")).toHaveLength(2);
    expect(rows(db, "issues")).toEqual([
      { ...repositoryId, number: 4, author_id: alice, closed_at: at(4) },
    ]);
    expect(rows(db, "discussion_answers")).toEqual([
      {
        ...repositoryId,
        number: 6,
        comment_id: 6000,
        asker_id: alice,
        author_id: id("bob"),
        chosen_at: at(6),
      },
    ]);
    const direct = { author_id: alice, parent_count: 1, via_pull_request: 0 };
    expect(rows(db, "commits")).toEqual([
      { ...repositoryId, ...direct, oid: "a", committed_at: at(7), via_pull_request: 1 },
      { ...repositoryId, ...direct, oid: "b", committed_at: at(8) },
      {
        ...repositoryId,
        ...direct,
        oid: "c",
        committed_at: at(9),
        author_id: null,
        parent_count: 2,
      },
    ]);
    expect(rows(db, "users")).toContainEqual({
      id: id("renovate"),
      login: "renovate",
      type: "Bot",
    });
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
    const commits = [commit("a", at(1), { author: { user: asCommitter } })];
    await crawl(db, [honojs({ pullRequests: [pullRequest(1, at(1), { author: bot })], commits })]);
    expect(rows(db, "users")).toEqual([
      { id: bot.databaseId, login: "copilot-swe-agent", type: "Bot" },
    ]);
  });

  it("選ばれた日時のない回答があっても、残りを保存して読み終える", async () => {
    const db = open();
    const unknown = discussion(1, at(1), { answerChosenAt: null });
    await crawl(db, [honojs({ discussions: [unknown, discussion(2, at(2))] })]);
    expect(numbersOf(db, "discussion_answers")).toEqual([2]);
    expect(missing(db, "2026-11", "2026-11")).toEqual([]);
  });

  it("更新の順に並んでいないDiscussionの一覧も、抜けなく読む", async () => {
    const db = open();
    const discussions = times(60, (index) => discussion(index, at(index)));
    const old = "2026-10-05T00:00:00Z";
    discussions.push(discussion(61, old, { sortedAt: at(61) }));
    await crawl(db, [honojs({ discussions })]);
    expect(numbersOf(db, "discussion_answers")).toEqual(times(60, (index) => index));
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

  it("レビューが50件を超えるPRは、すべてのレビューを読む", async () => {
    const db = open();
    const reviewers = times(230, (index) => user(`reviewer-${index}`));
    await crawl(db, [honojs({ pullRequests: [pullRequest(1, at(1), { reviewers })] })]);
    expect(rows(db, "reviews")).toHaveLength(230);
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
    ]);
    await crawl(db, [docs], { scope: pathScope("src") });
    expect(rows(db, "path_pull_requests")).toEqual([
      { repository_id: docs.id, path: "src", number: 1 },
    ]);
    expect(rows(db, "pull_requests")).toEqual([
      {
        repository_id: docs.id,
        number: 1,
        author_id: id("alice"),
        merged_at: at(1),
        merge_commit_oid: "merge-1",
      },
    ]);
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
    expect(requests.filter(({ operation }) => operation === "Files")).toHaveLength(2);
  });

  it("読んでいる間に更新されて先頭へ移ったPRも、保存する", async () => {
    const db = open();
    const docs = docsWith(times(120, (index) => pullRequest(index, at(index))));
    await crawl(db, [docs], {
      scope: pathScope("src"),
      beforeReply: ({ operation }, count) => {
        // 2ページ目の先頭になるはずのPRが、更新される。
        if (operation === "RepositoryPage" && count === 3) {
          docs.pullRequests[69]!.updatedAt = "2026-12-05T00:00:01Z";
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
    const reviewed = pullRequest(1, at(1), { updatedAt, reviewers: [user("bob")] });
    const after = honojs({ pullRequests: [reviewed, ...before.slice(1)] });
    const options = { now: "2026-12-20T00:00:00.000Z", refreshBefore: "2026-12-15T00:00:00.000Z" };
    expect(pagesOf(await crawl(db, [after], options))).toHaveLength(1);
    expect(rows(db, "reviews")).toHaveLength(1);
    expect(pagesOf(await crawl(db, [after], options))).toEqual([]);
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

  it("完了から見送りに変わったIssueを消す", async () => {
    const db = open();
    await crawl(db, [honojs({ issues: [issue(1, at(1)), issue(2, at(2))] })]);
    const changed = issue(1, "2026-12-06T00:00:00Z", { stateReason: "NOT_PLANNED" });
    await crawl(db, [honojs({ issues: [changed, issue(2, at(2))] })], {
      period: month("2026-12"),
      now: "2027-01-05T00:00:00.000Z",
    });
    expect(numbersOf(db, "issues")).toEqual([2]);
  });

  it("途中で止めて動かし直すと、保存したページを読まずに、同じ中身になる", async () => {
    const source = honojs({
      pullRequests: times(300, (index) => pullRequest(index, at(index))),
      issues: times(170, (index) => issue(1000 + index, at(index))),
      commits: times(400, (index) => commit(`oid-${index}`, at(index))),
    });
    const whole = open();
    const expected = pagesOf(await crawl(whole, [source])).length;

    const db = open();
    let count = 0;
    for (let run = 0; run < 20; run++) {
      count += pagesOf(await crawl(db, [source], { limit: 3 })).length;
    }
    expect(contentsOf(db)).toEqual(contentsOf(whole));
    expect(missing(db, "2026-11", "2026-11")).toEqual([]);
    // 1回に読む件数は、動かし直すたびに、小さいほうへ戻る。
    expect(count).toBeLessThan(expected * 2);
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
          source.pullRequests[69]!.updatedAt = "2026-12-05T00:00:01Z";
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
    const askedOids = (requests: Awaited<ReturnType<typeof crawl>>) =>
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
      expect(pagesOf(requests).length).toBeLessThan(8);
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
        expect(rows(db, "commits").filter((row) => row.via_pull_request === 0)).toMatchObject([
          { oid: "released" },
        ]);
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
        expect(rows(db, "commits").filter((row) => row.via_pull_request === 0)).toMatchObject([
          { oid: "direct" },
        ]);
      }
    });

    it("点を付けないコミットは、調べない", async () => {
      const commits = [
        commit("merge", at(1), { parents: { totalCount: 2 } }),
        commit("unknown", at(2), { author: { user: null } }),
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
      const together = requests.filter(({ variables }) => variables.associated);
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
        repository("a/answered", { ...quiet, discussions: [discussion(3, at(3))] }),
      ],
      { scope },
    );
    const read = pagesOf(requests).map(({ variables }) => variables.id);
    expect(read.toSorted()).toEqual(["R_a/answered", "R_a/closed", "R_a/pushed"]);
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
