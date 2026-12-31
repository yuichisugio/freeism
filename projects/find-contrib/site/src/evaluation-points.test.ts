/**
 * サイトで試した点が、小さなデータベースで評価のコマンドを動かした点と同じになることを確かめる。
 * @see ../../docs/specification/v0.3/main.ja.md 計算を試すところ
 */
import { execFile } from "node:child_process";
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, it } from "vite-plus/test";

import { saveItem } from "../../src/infra/chrome-web-store/store.ts";
import { storeId } from "../../src/infra/chrome-web-store/testing.ts";
import { createClient } from "../../src/infra/common/client.ts";
import { openDatabase, upsert } from "../../src/infra/common/database.ts";
import { target } from "../../src/infra/common/testing.ts";
import { finishRound, startRound } from "../../src/infra/common/units.ts";
import { saveArticles as saveDevToArticles } from "../../src/infra/dev-to/store.ts";
import { article } from "../../src/infra/dev-to/testing.ts";
import { crawlAdvisories } from "../../src/infra/github/advisories.ts";
import {
  advisory,
  commit,
  crawlFake,
  discussion,
  fakeAdvisories,
  issue,
  pullRequest,
  repository,
  user,
} from "../../src/infra/github/testing.ts";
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
import { inputsOf, pointOf } from "./testing.ts";

const run = promisify(execFile);
const packageRoot = fileURLToPath(new URL("../../", import.meta.url));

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

const commitsOf = (person: Person) =>
  twiceADay(person).map((time) =>
    commit(`${person.name}-${time}`, time, { author: { user: user(person.name) } }),
  );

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
  "code-github": ({ open, people }) => {
    let number = 0;
    const createAll = <T>(kind: KindId, create: (person: Person, date: string) => T) =>
      people
        .filter((person) => person.kind === kind)
        .flatMap((person) => datesOf(person).map((date) => create(person, date)));

    const hono = repository("honojs/hono", {
      pullRequests: [
        ...createAll("pull_request", ({ name }, date) =>
          pullRequest(++number, date, { author: user(name) }),
        ),
        ...createAll("review", ({ name }, date) =>
          pullRequest(++number, date, {
            author: user("author"),
            reviewers: [user(name), user("author")],
          }),
        ),
      ],
      issues: createAll("completed_issue", ({ name }, date) =>
        issue(++number, date, { author: user(name) }),
      ),
      discussions: createAll("discussion_answer", ({ name }, date) =>
        discussion(++number, date, { answer: { databaseId: ++number, author: user(name) } }),
      ),
      commits: people.filter(({ kind }) => kind === "direct_commit").flatMap(commitsOf),
    });
    return crawlFake(open("github"), [hono], { target: target({ repositories: ["honojs/hono"] }) });
  },

  "translation-github": ({ open, people }) => {
    const docs = { repository: "vuejs-translations/docs-ja", path: "src" };
    const pullRequests = people
      .flatMap((person) => twiceADay(person).map((date) => ({ date, author: user(person.name) })))
      .map(({ date, author }, index) => pullRequest(index + 1, date, { author }));
    return crawlFake(open("github"), [repository(docs.repository, { pullRequests })], {
      target: target({ translations: [docs] }),
    });
  },

  "vulnerability-github": ({ open, people }) => {
    const advisories = people.flatMap((person) =>
      datesOf(person).map((date, index) =>
        advisory(`${person.name}-${index}`, {
          published_at: date,
          credits: [[person.name, "reporter"]],
        }),
      ),
    );
    return crawlAdvisories({
      db: open("github"),
      client: createClient({
        requestsPerSecond: 1e6,
        fetch: fakeAdvisories(advisories).fetch,
        sleep: async () => {},
      }),
      now: () => new Date(FETCHED_AT),
    });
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

it("10の評価を、すべて確かめる", () => {
  expect(evaluations.map(({ folder }) => folder).toSorted()).toEqual(Object.keys(seeds).toSorted());
});

it.each(evaluations)(
  "$folder：ほかの評価のフォルダがなくても、使い方のとおりに計算でき、点が一致する",
  async (script) => {
    const { folder, kinds, steps } = script;
    const project = join(directory, folder);
    const copies = [
      "package.json",
      "src/infra",
      "src/calc-contrib/common",
      `src/calc-contrib/${folder}`,
    ];
    for (const path of copies) {
      await cp(join(packageRoot, path), join(project, path), {
        recursive: true,
        filter: (source) => basename(source) !== "results",
      });
    }
    const shell = (command: string) => run("bash", ["-c", command], { cwd: project });
    const people = kinds.flatMap((kind) =>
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
