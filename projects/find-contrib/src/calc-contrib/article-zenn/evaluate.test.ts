/** @see ./evaluate.ts */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { openDatabase, upsert } from "../../infra/common/database.ts";
import type { Period } from "../../infra/common/period.ts";
import type { Target } from "../../infra/common/target.ts";
import { finishRound, startRound } from "../../infra/common/units.ts";
import { saveArticles, saveAuthor } from "../../infra/zenn/store.ts";
import { evaluateArticles } from "../common/article-evaluation.ts";
import { zennEvaluation } from "./evaluate.ts";

const ZENN_SCHEMA = new URL("../../infra/zenn/schema.sql", import.meta.url);
const BOOKMARK_SCHEMA = new URL("../../infra/hatena-bookmark/schema.sql", import.meta.url);
/** 2026年11月までのデータが足りる、取得の日時。 */
const FETCHED_AT = new Date("2026-12-02T00:00:00Z");
const NOVEMBER: Period = { all: false, from: "2026-11", to: "2026-11" };

let directory: string;
let zennDatabase: string;
let bookmarkDatabase: string;
let zenn: DatabaseSync;
let bookmarks: DatabaseSync;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "find-contrib-"));
  zennDatabase = join(directory, "zenn.db");
  bookmarkDatabase = join(directory, "hatena-bookmark.db");
  zenn = openDatabase(zennDatabase, ZENN_SCHEMA);
  bookmarks = openDatabase(bookmarkDatabase, BOOKMARK_SCHEMA);
  finishRound(zenn, startRound(zenn, FETCHED_AT), FETCHED_AT);
});

afterEach(() => {
  zenn.close();
  bookmarks.close();
  rmSync(directory, { recursive: true });
  vi.restoreAllMocks();
});

// --------------------------------------------------
// データと実行
// --------------------------------------------------

/**
 * 記事を1件保存する。
 * bookmarkがnullなら、はてなブックマークの件数を保存しない。
 */
function addArticle(
  id: number,
  {
    username = "alice_z",
    title = `記事${id}`,
    publishedAt = "2026-11-03T01:23:45Z",
    liked = 0,
    bookmark = 0 as number | null,
    topics = [] as string[],
  } = {},
): string {
  const path = `/${username}/articles/slug-${id}`;
  saveArticles(
    zenn,
    [
      {
        id,
        path,
        title,
        article_type: "tech",
        published_at: publishedAt,
        body_updated_at: null,
        liked_count: liked,
        comments_count: 0,
        bookmarked_count: 0,
        body_letters_count: 100,
        user: { id: 1, username },
        publication: null,
      },
    ],
    FETCHED_AT.toISOString(),
  );
  for (const topic of topics) upsert(zenn, "article_topics", { article_id: id, topic });

  const url = `https://zenn.dev${path}`;
  if (bookmark !== null) {
    upsert(bookmarks, "bookmarks", {
      url,
      count: bookmark,
      fetched_at: FETCHED_AT.toISOString(),
    });
  }
  return url;
}

/** トピックを読み終えたことを記録する。 */
function addTopicUnit(name: string): void {
  upsert(zenn, "units", {
    kind: "topic",
    name,
    status: "done",
    fetched_at: FETCHED_AT.toISOString(),
  });
}

/** honoを対象にする指定を作り、changesの項目を置き換える。 */
function target(changes: Partial<Target> = {}): Target {
  return {
    name: "hono",
    repositories: [],
    keywords: ["Hono"],
    zennTopics: ["Hono"],
    qiitaTags: [],
    devToTags: [],
    stackOverflowTags: [],
    openCollective: [],
    chromeExtensions: [],
    packages: [],
    translations: [],
    ...changes,
  };
}

/** 作ったデータベースを評価する。 */
const run = (changes: Partial<Parameters<typeof evaluateArticles>[1]> = {}) =>
  evaluateArticles(zennEvaluation, {
    database: zennDatabase,
    bookmarkDatabase,
    period: NOVEMBER,
    target: null,
    ...changes,
  });

/** 評価した貢献を返す。 */
const evaluate = (changes: Parameters<typeof run>[0] = {}) => run(changes).contributions;

const urlsOf = (contributions: { url: string }[]) => contributions.map(({ url }) => url);

describe("Zennの記事の評価", () => {
  // --------------------------------------------------
  // 点と絞り込み
  // --------------------------------------------------

  it("いいね8とブックマーク2の記事を50点、反応のない記事を0点とし、どちらも結果に入れる", () => {
    addArticle(1, { liked: 8, bookmark: 2 });
    addArticle(2, { username: "carol" });

    expect(evaluate().map(({ user, count, points }) => [user, count, points])).toEqual([
      ["alice_z", 10, 50],
      ["carol", 0, 0],
    ]);
  });

  it("仕様書のresult.jsonlの例と同じ行を返す", () => {
    addArticle(1, { liked: 8, bookmark: 2 });
    zenn.exec("UPDATE articles SET url = 'https://zenn.dev/alice_z/articles/0123456789abcd'");
    bookmarks.exec("UPDATE bookmarks SET url = 'https://zenn.dev/alice_z/articles/0123456789abcd'");
    saveAuthor(zenn, "alice_z", "alice");

    expect(evaluate().map((contribution) => JSON.stringify(contribution))).toEqual([
      '{"kind":"article","service":"zenn","target":null,"user":"alice_z","userId":null,"userUrl":"https://zenn.dev/alice_z","github":"alice","url":"https://zenn.dev/alice_z/articles/0123456789abcd","date":"2026-11-03T01:23:45Z","count":10,"max":100,"degree":0.5,"points":50}',
    ]);
  });

  it("トピックか題名が一致した記事だけを、1回ずつ数える", () => {
    addTopicUnit("hono");
    const byTopic = addArticle(1, { topics: ["hono"] });
    const byTitle = addArticle(2, { title: "Honoで作る" });
    const byBoth = addArticle(3, { title: "Honoの紹介", topics: ["hono", "typescript"] });
    addArticle(4, { title: "Honor of Kings", topics: ["game"] });

    const contributions = evaluate({ target: target() });

    expect(urlsOf(contributions)).toEqual([byTopic, byTitle, byBoth]);
    expect(contributions.map((contribution) => contribution.target)).toEqual([
      "hono",
      "hono",
      "hono",
    ]);
  });

  it("targetのzennTopicsとkeywordsがどちらも空なら、0件を返す", () => {
    addArticle(1, { title: "Honoで作る", topics: ["hono"] });

    expect(evaluate({ target: target({ zennTopics: [], keywords: [] }) })).toEqual([]);
  });

  // --------------------------------------------------
  // 期間
  // --------------------------------------------------

  it("月の境目をUTCで分ける", () => {
    const last = addArticle(1, { publishedAt: "2026-11-30T23:59:59Z" });
    addArticle(2, { publishedAt: "2026-12-01T00:00:00Z" });

    expect(urlsOf(evaluate())).toEqual([last]);
  });

  it("複数の月の結果が、1か月ずつの結果を足したものと同じになる", () => {
    addArticle(1, { publishedAt: "2026-11-03T00:00:00Z", liked: 3 });
    addArticle(2, { publishedAt: "2026-10-31T23:59:59Z", liked: 5 });
    const month = (value: string): Period => ({ all: false, from: value, to: value });

    const both = evaluate({ period: { all: false, from: "2026-10", to: "2026-11" } });

    expect(both).toHaveLength(2);
    expect(both).toEqual([
      ...evaluate({ period: month("2026-10") }),
      ...evaluate({ period: month("2026-11") }),
    ]);
    expect(evaluate({ period: { all: true } })).toEqual(both);
  });

  it("全期間なら取得が終わった最後の月を、月の指定なら指定した月を、表示する期間にする", () => {
    const later = new Date("2027-01-02T00:00:00Z");
    finishRound(zenn, startRound(zenn, later), later);

    expect(run({ period: { all: true } }).label).toBe("全期間（〜2026-12）");
    expect(run().label).toBe("2026-11");
  });

  it("記事が1件もないトピックがあれば表示して、評価は続ける", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    for (const topic of ["hono", "next.js", "rare"]) addTopicUnit(topic);
    const url = addArticle(1, { topics: ["hono"] });

    const contributions = evaluate({ target: target({ zennTopics: ["Hono", "Next.js", "rare"] }) });

    expect(urlsOf(contributions)).toEqual([url]);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      "zennTopicsに、記事が1件もない名前があります: next.js、rare",
    );
  });

  // --------------------------------------------------
  // 始める前の確認
  // --------------------------------------------------

  it("Zennの取得が足りなければ、足りない月と取得のコマンドを表示する", () => {
    expect(() => evaluate({ period: { all: false, from: "2026-11", to: "2027-01" } })).toThrow(
      /データが足りない月があります: 2026-12、2027-01\n先に取得してください: node src\/infra\/zenn\/fetch\.ts --all$/,
    );
  });

  it.each([
    ["期間が足りない", { period: { all: false, from: "2026-12", to: "2026-12" } as const }],
    ["データベースがない", { database: "none.db" }],
  ])("targetがあり%sときは、--targetを付けた取得のコマンドを表示する", (_case, changes) => {
    expect(() => evaluate({ ...changes, target: target() })).toThrow(
      "先に取得してください: node src/infra/zenn/fetch.ts --all --target {対象のファイル}",
    );
  });

  it("targetのトピックを読んでいなければ、--targetを付けた取得のコマンドを表示する", () => {
    addTopicUnit("hono");

    expect(() => evaluate({ target: target({ zennTopics: ["Hono", "HonoX"] }) })).toThrow(
      "読んでいないトピックがあります: honox\n先に取得してください: node src/infra/zenn/fetch.ts --all --target {対象のファイル}",
    );
  });

  it("ブックマークのない記事があれば、件数と取得のコマンドを表示する", () => {
    addArticle(1, { bookmark: null });
    addArticle(2, { bookmark: null });
    addArticle(3);

    expect(() => evaluate()).toThrow(
      "はてなブックマークの件数がない記事が2件あります。\n先に取得してください: node src/infra/hatena-bookmark/fetch.ts --service zenn --month 2026-11",
    );
  });

  it("複数の月を指定したら、同じ期間のブックマークの取得のコマンドを表示する", () => {
    addArticle(1, { bookmark: null });

    expect(() => evaluate({ period: { all: false, from: "2026-10", to: "2026-11" } })).toThrow(
      "node src/infra/hatena-bookmark/fetch.ts --service zenn --from 2026-10 --to 2026-11",
    );
  });

  it("bookmarkDatabaseがnullなら、いいねだけで計算する", () => {
    addArticle(1, { liked: 10, bookmark: null });

    expect(evaluate({ bookmarkDatabase: null })).toMatchObject([{ count: 10, points: 50 }]);
  });
});
