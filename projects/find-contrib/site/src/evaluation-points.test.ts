/**
 * サイトで試した点が、小さなデータベースで評価のコマンドを動かした点と同じになることを確かめる。
 * @see ../../docs/specification/v0.3/main.ja.md 計算を試すところ
 */
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, expect, it } from "vite-plus/test";

import type { Kind as ActivityKind } from "../../src/calc-contrib/code-github/factors.ts";
import { saveItem } from "../../src/infra/chrome-web-store/store.ts";
import { storeId } from "../../src/infra/chrome-web-store/testing.ts";
import { openDatabase, upsert } from "../../src/infra/common/database.ts";
import { finishRound, startRound } from "../../src/infra/common/units.ts";
import { saveArticles as saveDevToArticles } from "../../src/infra/dev-to/store.ts";
import { article } from "../../src/infra/dev-to/testing.ts";
import { saveMaintainers, saveSponsorships } from "../../src/infra/github-sponsors/store.ts";
import { saveDonations, saveRecipient } from "../../src/infra/open-collective/store.ts";
import { donation, recipient } from "../../src/infra/open-collective/testing.ts";
import { dayUnits } from "../../src/infra/qiita/crawl.ts";
import { saveItems } from "../../src/infra/qiita/store.ts";
import { item } from "../../src/infra/qiita/testing.ts";
import { saveQuestions } from "../../src/infra/stack-overflow/store.ts";
import { answer, question } from "../../src/infra/stack-overflow/testing.ts";
import { saveArticles as saveZennArticles } from "../../src/infra/zenn/store.ts";
import { roundPoints } from "./lib/format.ts";
import type { KindId, Values } from "./lib/kinds.ts";
import { evaluations } from "./lib/scripts.ts";
import { copyFolders, inputsOf, pointOf, runShell } from "./testing.ts";

/** 2026年11月までのデータが足りる、取得の日時。 */
const FETCHED_AT = "2026-12-01T00:00:00.000Z";
const PUBLISHED_AT = "2026-11-03T00:00:00Z";

/** 1人に、1つの種類の量を1つずつ割り当てる。 */
type Person = { name: string; kind: KindId; values: Values };
type Seed = (options: {
  /** 一時フォルダの、サービスのデータベースを開く。 */
  open: (service: string) => DatabaseSync;
  /** 対象のファイル。 */
  targetPath: string;
  people: Person[];
}) => Promise<void> | void;

// --------------------------------------------------
// データベース
// --------------------------------------------------

/** 読み終えた単位を記録する。 */
const finishUnits = (db: DatabaseSync, kind: string, names: string[]) => {
  for (const name of names)
    upsert(db, "units", { kind, name, status: "done", fetched_at: FETCHED_AT });
};

/** 件数の分だけ、1日ずつ進めた日時を返す。 */
const datesOf = ({ values }: Person) =>
  Array.from(
    { length: Number(values.count) },
    (_, index) => `2026-11-${String(index + 1).padStart(2, "0")}T01:00:00Z`,
  );

/** 1日に2回ずつの日時を返す。 */
const twiceADay = (person: Person) =>
  datesOf(person).flatMap((date) => [date, date.replace("T01", "T02")]);

/** GitHubのアカウントを保存する。IDは、peopleの順の番号とする。 */
const saveGithubUsers = (db: DatabaseSync, people: Person[]) => {
  for (const [id, { name }] of people.entries())
    upsert(db, "users", { id, login: name, type: "User" });
};

/** リポジトリと、全期間を読み終えた範囲を保存する。IDは、名前と同じにする。 */
const saveGithubRepository = (db: DatabaseSync, name: string, createdAt: string, path = "") => {
  upsert(db, "repositories", { id: name, name, stars: 0, created_at: createdAt });
  upsert(db, "reads", { repository_id: name, path, from_month: "", read_at: FETCHED_AT });
};

/** PUBLISHED_ATの、days日前の日時を返す。 */
const daysBefore = (days: number) =>
  new Date(Date.parse(PUBLISHED_AT) - days * 24 * 60 * 60 * 1000).toISOString();

/** GitHubの活動の、1件を入れる表と、その行。リポジトリのIDは除く。 */
type ActivityRows = [table: string, row: Record<string, string | number | null>][];

/** GitHubの活動の種類ごとに、actorの1件を表す行を作る。 */
const activityRows = (
  kind: ActivityKind,
  actor: number,
  { lines = 0, characters = 0, good = 0, bad = 0, days = 0 }: Record<string, number>,
): ActivityRows => {
  /** 評価する期間より前に作られた日時。 */
  const old = daysBefore(365);
  const startedAt = daysBefore(days);
  const reactions = { good, bad };
  const pullRequest = {
    number: 1,
    created_at: old,
    state: "OPEN",
    lines: 0,
    characters: 0,
    good: 0,
    bad: 0,
  };
  const merged = { state: "MERGED", merged_at: PUBLISHED_AT };
  const issue = {
    number: 1,
    created_at: old,
    state: "OPEN",
    closed_automatically: 0,
    characters,
    good: 0,
    bad: 0,
  };
  const closed = { closed_at: PUBLISHED_AT };
  const discussion = { number: 1, created_at: old, state: "OPEN", characters: 0, good: 0, bad: 0 };
  const commit = { oid: "a", authored_at: PUBLISHED_AT, parent_count: 1, lines, characters };
  const author = { oid: "a", author_id: actor };
  const activity = {
    kind,
    id: "1",
    actor_id: actor,
    acted_at: PUBLISHED_AT,
    characters,
    ...reactions,
  };
  const onIssue = { subject: "issues/1", path: "issues/1#1", subject_created_at: startedAt };
  const onRepository = { subject: "", path: "" };

  const rows: Record<ActivityKind, ActivityRows> = {
    pull_request: [
      [
        "pull_requests",
        { ...pullRequest, ...merged, author_id: actor, lines, characters, ...reactions },
      ],
    ],
    co_author: [
      ["pull_requests", { ...pullRequest, ...merged }],
      ["commits", { ...commit, committed_at: old, pull_request_number: 1 }],
      ["commit_authors", author],
    ],
    direct_commit: [
      ["commits", { ...commit, committed_at: PUBLISHED_AT, pull_request_number: 0 }],
      ["commit_authors", author],
    ],
    opened_pull_request: [
      [
        "pull_requests",
        { ...pullRequest, author_id: actor, created_at: PUBLISHED_AT, characters, ...reactions },
      ],
    ],
    review: [
      ["pull_requests", { ...pullRequest, created_at: startedAt, lines }],
      [
        "activities",
        { ...activity, subject: "pull/1", path: "pull/1#1", subject_created_at: startedAt },
      ],
    ],
    pull_request_close: [
      [
        "pull_requests",
        {
          ...pullRequest,
          ...closed,
          state: "CLOSED",
          created_at: startedAt,
          closer_id: actor,
          lines,
          characters,
        },
      ],
    ],
    issue: [["issues", { ...issue, author_id: actor, created_at: PUBLISHED_AT, ...reactions }]],
    completed_issue: [
      ["issues", { ...issue, ...closed, state: "COMPLETED", author_id: actor, ...reactions }],
    ],
    issue_close: [
      [
        "issues",
        { ...issue, ...closed, state: "NOT_PLANNED", created_at: startedAt, closer_id: actor },
      ],
    ],
    discussion: [
      [
        "discussions",
        { ...discussion, author_id: actor, created_at: PUBLISHED_AT, characters, ...reactions },
      ],
    ],
    discussion_answer: [
      [
        "discussions",
        {
          ...discussion,
          created_at: startedAt,
          answer_id: 1,
          answerer_id: actor,
          answered_at: PUBLISHED_AT,
          chosen_at: PUBLISHED_AT,
          answer_characters: characters,
          answer_good: good,
          answer_bad: bad,
        },
      ],
    ],
    release: [["activities", { ...activity, subject: "releases/tag/1", path: "releases/tag/1" }]],
    comment: [["activities", { ...activity, ...onIssue }]],
    label: [["activities", { ...activity, ...onIssue }]],
    assign: [["activities", { ...activity, ...onIssue }]],
    reaction: [["activities", { ...activity, ...onIssue }]],
    fork: [["activities", { ...activity, ...onRepository }]],
    star: [["activities", { ...activity, ...onRepository }]],
    watch: [["activities", { ...activity, ...onRepository, acted_at: null }]],
  };
  return rows[kind];
};

/** 保存した記事に、はてなブックマークの数を付ける。 */
const saveBookmarks = (articles: DatabaseSync, bookmarks: DatabaseSync, people: Person[]) => {
  const find = articles.prepare("SELECT url FROM articles WHERE username = ?");
  for (const { name, values } of people) {
    upsert(bookmarks, "bookmarks", {
      url: find.get(name)!.url as string,
      count: Number(values.marks),
      fetched_at: FETCHED_AT,
    });
  }
};

/** 評価のフォルダごとの、人の量をデータベースに入れる方法。 */
const seeds: Record<string, Seed> = {
  "code-github": async ({ open, people, targetPath }) => {
    const db = open("github");
    saveGithubUsers(db, people);
    // リポジトリの古さを変えるため、1人ずつリポジトリを分ける。
    const repositories = people.map(({ name }) => `oss/${name}`);
    for (const [index, { kind, values }] of people.entries()) {
      const { years = 0, ...amounts } = values as Record<string, number>;
      saveGithubRepository(db, repositories[index]!, daysBefore(years * 365));
      for (const [table, row] of activityRows(kind as ActivityKind, index, amounts)) {
        upsert(db, table, { repository_id: repositories[index]!, ...row });
      }
    }
    await writeFile(targetPath, JSON.stringify({ name: "oss", repositories }));
  },

  "translation-github": ({ open, people }) => {
    const db = open("github");
    const [repository, path] = ["vuejs-translations/docs-ja", "src"];
    saveGithubUsers(db, people);
    saveGithubRepository(db, repository, PUBLISHED_AT, path);
    const merged = people.flatMap((person, id) => twiceADay(person).map((date) => ({ id, date })));
    for (const [number, { id, date }] of merged.entries()) {
      const key = { repository_id: repository, number };
      upsert(db, "pull_requests", {
        ...key,
        author_id: id,
        created_at: date,
        state: "MERGED",
        merged_at: date,
        lines: 0,
        characters: 0,
        good: 0,
        bad: 0,
      });
      upsert(db, "path_pull_requests", { ...key, path });
    }
  },

  "vulnerability-github": ({ open, people }) => {
    const db = open("github");
    saveGithubUsers(db, people);
    for (const [user_id, person] of people.entries()) {
      for (const published_at of datesOf(person)) {
        const id = `${person.name}-${published_at}`;
        upsert(db, "advisories", { id, repository_name: "honojs/hono", published_at });
        upsert(db, "advisory_credits", { advisory_id: id, user_id, role: "reporter" });
      }
    }
    finishRound(db, startRound(db, new Date(FETCHED_AT)), new Date(FETCHED_AT));
  },

  "article-zenn": ({ open, people }) => {
    const db = open("zenn");
    saveZennArticles(
      db,
      people.map(({ name, values }, index) => ({
        id: index,
        path: `/${name}/articles/${index}`,
        title: "Honoの記事",
        article_type: "tech",
        published_at: PUBLISHED_AT,
        body_updated_at: null,
        liked_count: Number(values.likes),
        comments_count: 0,
        bookmarked_count: 0,
        body_letters_count: 0,
        user: { id: index, username: name },
        publication: null,
      })),
      FETCHED_AT,
    );
    finishUnits(db, "topic", ["hono"]);
    finishRound(db, startRound(db, new Date(FETCHED_AT)), new Date(FETCHED_AT));
    saveBookmarks(db, open("hatena-bookmark"), people);
  },

  "article-qiita": ({ open, people }) => {
    const db = open("qiita");
    saveItems(
      db,
      people.map(({ name, values }, index) =>
        item(String(index), PUBLISHED_AT, {
          tags: [{ name: "Hono" }],
          likes_count: Number(values.likes),
          user: { id: name, permanent_id: index, github_login_name: null },
        }),
      ),
      FETCHED_AT,
    );
    finishUnits(db, "day", dayUnits("2026-11"));
    saveBookmarks(db, open("hatena-bookmark"), people);
  },

  "article-dev-to": ({ open, people }) => {
    const db = open("dev-to");
    saveDevToArticles(
      db,
      people.map(({ name, values }, index) =>
        article(index, PUBLISHED_AT, {
          tag_list: ["hono"],
          public_reactions_count: Number(values.likes),
          user: { username: name, github_username: null },
        }),
      ),
      FETCHED_AT,
    );
    finishUnits(db, "tag", ["hono"]);
    saveBookmarks(db, open("hatena-bookmark"), people);
  },

  "answer-stack-overflow": ({ open, people }) => {
    const db = open("stack-overflow");
    const answers = people.map(({ name, values }, index) =>
      answer(index, PUBLISHED_AT, {
        score: Number(values.votes),
        is_accepted: values.accepted === "yes",
        owner: { user_id: 100 + index, display_name: name },
      }),
    );
    saveQuestions(db, [question(1, PUBLISHED_AT, { answers })], FETCHED_AT);
    finishUnits(
      db,
      "tag",
      Array.from({ length: 19 }, (_, index) => `hono/${2008 + index}`),
    );
  },

  "sponsor-open-collective": ({ open, people }) => {
    const db = open("open-collective");
    const donations = people.flatMap(({ name, values }) =>
      // 1か月に2回に分けて寄付する。
      [3, 4].map((day) =>
        donation(`${name}-${day}`, `2026-11-0${day}T00:00:00Z`, {
          cents: Number(values.dollars) * 50,
          fromAccount: {
            id: name,
            slug: name,
            isIncognito: false,
            isGuest: false,
            socialLinks: [],
          },
          toAccount: { id: "babel-id", slug: "babel", repositoryUrl: null },
        }),
      ),
    );
    saveDonations(db, donations, FETCHED_AT);
    finishUnits(db, "month/babel", ["2026-11"]);
  },

  "sponsor-github": ({ open, people }) => {
    const db = open("github-sponsors");
    const account = (databaseId: number, login: string) => ({
      __typename: "User",
      databaseId,
      login,
    });
    // 評価する期間は1か月なので、件数の分だけ支援先を分ける。
    const maintainers = Array.from(
      { length: Math.max(...people.map(({ values }) => Number(values.count))) },
      (_, index) => account(1000 + index, `maintainer-${index}`),
    );
    saveMaintainers(db, "honojs/hono", maintainers);
    for (const [index, { databaseId }] of maintainers.entries()) {
      const sponsorships = people.flatMap(({ name, values }, id) =>
        index < Number(values.count)
          ? [
              {
                createdAt: PUBLISHED_AT,
                isActive: true,
                isOneTimePayment: false,
                tierSelectedAt: null,
                sponsorEntity: account(id, name),
              },
            ]
          : [],
      );
      saveSponsorships(db, databaseId, sponsorships, FETCHED_AT);
    }
    finishUnits(db, "repository", ["honojs/hono"]);
    finishUnits(
      db,
      "sponsorable",
      maintainers.map(({ databaseId }) => String(databaseId)),
    );
  },

  "admin-open-collective": async ({ open, people, targetPath }) => {
    const db = open("open-collective");
    // 評価する期間は1か月なので、件数の分だけ寄付先を分ける。
    const names = Array.from(
      { length: Math.max(...people.map(({ values }) => Number(values.count))) },
      (_, index) => `oss-${index}`,
    );
    for (const [index, slug] of names.entries()) {
      const admins = people.filter(({ values }) => index < Number(values.count));
      saveRecipient(
        db,
        recipient(
          slug,
          admins.map(({ name }) => [name, PUBLISHED_AT]),
        ),
        FETCHED_AT,
      );
    }
    finishUnits(db, "recipient", names);
    await writeFile(targetPath, JSON.stringify({ name: "babel", openCollective: names }));
  },

  "extension-chrome-web-store": async ({ open, people, targetPath }) => {
    const db = open("chrome-web-store");
    const ids = people.map((_, index) => storeId("abcdefghijklmnop"[index]!));
    for (const [index, { name, values }] of people.entries()) {
      saveItem(
        db,
        {
          id: ids[index]!,
          type: "extension",
          name: "拡張機能",
          category: null,
          users: Number(values.users),
          ratingAverage: Number(values.stars),
          ratingCount: Number(values.ratings),
          publishedAt: PUBLISHED_AT,
          updatedAt: PUBLISHED_AT,
          publisherId: name,
          publisherName: name,
          officialSite: null,
        },
        FETCHED_AT,
      );
    }
    finishUnits(db, "item", ids);
    await writeFile(targetPath, JSON.stringify({ name: "react", chromeExtensions: ids }));
  },
};

// --------------------------------------------------
// 実行
// --------------------------------------------------

let directory: string;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "evaluation-points-"));
});
afterAll(() => rm(directory, { recursive: true }));

it("11の評価を、すべて確かめる", () => {
  expect(evaluations.map(({ folder }) => folder).toSorted()).toEqual(Object.keys(seeds).toSorted());
});

it.each(evaluations)(
  "$folder：ほかの評価のフォルダがなくても、使い方のとおりに計算でき、点が一致する",
  async (script) => {
    const { folder, kinds, steps } = script;
    const project = join(directory, folder);
    await copyFolders(project, ["infra", "calc-contrib/common", `calc-contrib/${folder}`]);
    const shell = (command: string) => runShell(command, project);
    // ウォッチは、全期間の評価だけで数えるため、月を指定する使い方では0件になる。
    const people = kinds
      .filter((kind) => kind !== "watch")
      .flatMap((kind) =>
        inputsOf(kind).map((values, index): Person => ({ name: `${kind}-${index}`, kind, values })),
      );

    const prepare = steps.find(({ command }) => command.endsWith("> target.json"));
    if (prepare) await shell(prepare.command);
    const databases: DatabaseSync[] = [];
    const open = (service: string) => {
      const schema = new URL(`../../src/infra/${service}/schema.sql`, import.meta.url);
      databases.push(
        openDatabase(join(project, `src/infra/${service}/results/${service}.db`), schema),
      );
      return databases.at(-1)!;
    };
    await seeds[folder]!({ open, targetPath: join(project, "target.json"), people });
    for (const db of databases) db.close();
    await shell(steps.at(-1)!.command);

    const results = join(project, "src/calc-contrib", folder, "results");
    const [output] = await readdir(results);
    const lines = (await readFile(join(results, output!, "result.jsonl"), "utf8"))
      .trim()
      .split("\n");
    const points = new Map<string, number>();
    for (const line of lines) {
      const contribution = JSON.parse(line) as { user: string; points: number };
      points.set(contribution.user, (points.get(contribution.user) ?? 0) + contribution.points);
    }
    const names = people.map(({ name }) => name);
    expect(names.map((name) => [name, roundPoints(points.get(name) ?? 0)])).toEqual(
      people.map(({ name, kind, values }) => [name, pointOf(kind, values)]),
    );
  },
);
