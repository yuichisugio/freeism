/**
 * Zennの全記事、本、スクラップと、執筆者のGitHub名を、単位に分けて集める。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「Zenn」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import type { Client } from "../common/client.ts";
import { CommandError } from "../common/command.ts";
import { upsert } from "../common/database.ts";
import {
  addUnits,
  finishRound,
  runUnits,
  startRound,
  unavailableCounts,
  unreadUnits,
  type Status,
  type Unit,
} from "../common/units.ts";
import {
  createZennApi,
  matchesConditions,
  MAX_ARTICLES,
  type ZennArticle,
  type ZennBook,
  type ZennFeedItem,
  type ZennScrap,
} from "./api.ts";
import { saveArticles, saveAuthor, saveBooks, saveScraps } from "./store.ts";

/** 同時に読む単位の数。 */
const CONCURRENCY = 6;
/** 一覧がこの件数以上なら、上限に達したとみなす。 */
const NEARLY_MAX_ARTICLES = MAX_ARTICLES * 0.95;

/** 単位の保存の処理。 */
type Save = (fetchedAt: string) => Status;

/**
 * 記事の件数と、種類ごとの見られなかった単位の件数を表示する。
 * 403で遮断されたものも見られないものになるため、欠けた量が分かるようにする。
 */
function printSummary(db: DatabaseSync): void {
  const { articles } = db.prepare("SELECT COUNT(*) AS articles FROM articles").get() as {
    articles: number;
  };
  const unavailable = unavailableCounts(db).map(({ kind, count }) => `${kind} ${count}件`);
  const lines = [`Zennの取得が終わりました。記事: ${articles}件`];
  if (unavailable.length > 0) lines.push(`見られなかった単位: ${unavailable.join("、")}`);
  console.log(lines.join("\n"));
}

/**
 * Zennの記事、本、スクラップと、執筆者のGitHub名を集める。
 * 失敗した単位があれば、一覧を書いたエラーを投げ、回を終わらせない。
 */
export async function crawlZenn({
  db,
  client,
  topics,
  topicCount = 1500,
  now = () => new Date(),
}: {
  db: DatabaseSync;
  client: Client;
  /** 記事の多い順の上位に加えて読むトピック。 */
  topics: string[];
  topicCount?: number;
  now?: () => Date;
}): Promise<void> {
  const api = createZennApi(client);

  // --------------------------------------------------
  // 単位の読み方
  // --------------------------------------------------

  /**
   * 条件に合う記事を読む。
   * 上限に達した一覧は、人気順でも読んで範囲を広げる。
   */
  async function readList(conditions: Record<string, string>): Promise<ZennArticle[]> {
    const latest = await api.articles({ order: "latest", ...conditions });
    if (latest.length < NEARLY_MAX_ARTICLES) return latest;
    return latest.concat(await api.articles({ order: "alltime", ...conditions }));
  }

  /**
   * 執筆者かPublicationの記事を読む。
   * ほかの記事が混ざった応答は、すべて捨てる。
   */
  async function readOwned(
    conditions: Record<string, string>,
    onIgnored?: () => void,
  ): Promise<Save> {
    const articles = await readList(conditions);
    return (fetchedAt) => {
      if (!articles.every((article) => matchesConditions(article, conditions))) {
        onIgnored?.();
        return "unavailable";
      }
      saveArticles(db, articles, fetchedAt);
      return "done";
    };
  }

  const feedSavers = {
    books: (items: ZennFeedItem[]) => saveBooks(db, items as ZennBook[]),
    scraps: (items: ZennFeedItem[]) => saveScraps(db, items as ZennScrap[]),
  };

  /**
   * 本かスクラップの全体の一覧の1ページを読む。
   * 続きがあれば、次のページを単位に足す。
   */
  async function readFeedPage(
    kind: "books" | "scraps",
    unitKind: string,
    page: string,
  ): Promise<Save> {
    const { items, next } = await api.feed(kind, { page });
    return () => {
      feedSavers[kind](items);
      if (next) addUnits(db, unitKind, [String(next)]);
      return "done";
    };
  }

  /**
   * 執筆者の本かスクラップを、最後のページまで読む。
   * ほかの人のものが混ざった応答は、すべて捨てる。
   */
  async function readFeedAuthor(kind: "books" | "scraps", username: string): Promise<Save> {
    const found: ZennFeedItem[] = [];
    for (let page: number | null = 1; page;) {
      const { items, next } = await api.feed(kind, { username, page: String(page) });
      if (!items.every((item) => matchesConditions(item, { username }))) {
        return () => "unavailable";
      }
      found.push(...items);
      page = next;
    }
    return () => {
      feedSavers[kind](found);
      return "done";
    };
  }

  /** 単位の種類ごとに、取得してから保存の処理を返す。 */
  const readers: Record<string, (name: string) => Promise<Save>> = {
    sitemap: async () => {
      const sitemap = await api.sitemap();
      return (fetchedAt) => {
        for (const url of sitemap.articles) {
          upsert(db, "sitemap_articles", { url, fetched_at: fetchedAt });
        }
        addUnits(db, "author", sitemap.authors);
        addUnits(db, "publication", sitemap.publications);
        addUnits(db, "book_author", sitemap.bookAuthors);
        return "done";
      };
    },
    topics: async () => {
      const names = await api.topics(topicCount);
      return () => {
        addUnits(
          db,
          "topic",
          names.map((name) => name.toLowerCase()),
        );
        return "done";
      };
    },
    feed: async () => {
      const articles = await readList({});
      return (fetchedAt) => {
        saveArticles(db, articles, fetchedAt);
        return "done";
      };
    },
    topic: async (topic) => {
      const articles = await readList({ topicname: topic });
      return (fetchedAt) => {
        saveArticles(db, articles, fetchedAt);
        for (const article of articles) {
          upsert(db, "article_topics", { article_id: article.id, topic });
        }
        return "done";
      };
    },
    // Publicationの名前は、記事のURLから執筆者の名前として集まることがある。
    author: (name) => readOwned({ username: name }, () => addUnits(db, "publication", [name])),
    publication: (name) => readOwned({ publication_name: name }),
    article: async (url) => {
      const article = await api.article(url.split("/").at(-1)!);
      return (fetchedAt) => {
        if (!article) return "unavailable";
        saveArticles(db, [article], fetchedAt);
        return "done";
      };
    },
    profile: async (username) => {
      const githubName = await api.githubName(username);
      return () => {
        if (githubName === undefined) return "unavailable";
        saveAuthor(db, username, githubName);
        return "done";
      };
    },
    book_page: (page) => readFeedPage("books", "book_page", page),
    scrap_page: (page) => readFeedPage("scraps", "scrap_page", page),
    book_author: (name) => readFeedAuthor("books", name),
    scrap_author: (name) => readFeedAuthor("scraps", name),
  };

  // --------------------------------------------------
  // 手順
  // --------------------------------------------------

  const round = startRound(db, now());
  // 手順2で失敗した単位は手順3でも試すため、重なりを除いて集める。
  const failed = new Set<string>();
  /** kindsの単位を読み、失敗した単位を集める。 */
  const run = async (label: string, kinds: string[]) => {
    const names = await runUnits(db, {
      label,
      unread: () => unreadUnits(db, kinds, round),
      concurrency: CONCURRENCY,
      now,
      fetch: ({ kind, name }: Unit) => readers[kind]!(name),
      save: (_unit, save, fetchedAt) => save(fetchedAt),
    });
    for (const name of names) failed.add(name);
  };

  // 1. サイトマップと新着の一覧から、執筆者とPublicationの名前を集める。
  for (const kind of ["sitemap", "topics", "feed"]) addUnits(db, kind, [""]);
  addUnits(
    db,
    "topic",
    topics.map((topic) => topic.toLowerCase()),
  );
  await run("Zennの名前集め", ["sitemap", "topics", "feed", "topic"]);

  // 2. 執筆者とPublicationごとに、記事の一覧を読む。
  await run("Zennの執筆者とPublication", ["author", "publication"]);

  // 3. サイトマップにあって、まだない記事を、1件ずつ読む。
  // そこで初めて分かった執筆者とPublicationの一覧も読む。
  const missing = db
    .prepare("SELECT url FROM sitemap_articles WHERE url NOT IN (SELECT url FROM articles)")
    .all();
  addUnits(
    db,
    "article",
    missing.map((row) => row.url as string),
  );
  await run("Zennの記事1件", ["article", "author", "publication"]);

  /** 保存した行にある執筆者の名前を返す。 */
  const usernames = (table: "articles" | "books" | "scraps") =>
    db
      .prepare(`SELECT DISTINCT username FROM ${table} WHERE username IS NOT NULL`)
      .all()
      .map((row) => row.username as string);

  // 4. 記事のある執筆者のGitHub名を読む。
  addUnits(db, "profile", usernames("articles"));
  await run("ZennのGitHub名", ["profile"]);

  // 5. 本とスクラップを全体の一覧から読み、一覧に出ないものを執筆者ごとの一覧で補う。
  for (const kind of ["book_page", "scrap_page"]) addUnits(db, kind, ["1"]);
  await run("Zennの本とスクラップ", ["book_page", "scrap_page"]);
  addUnits(db, "book_author", usernames("books"));
  addUnits(db, "scrap_author", usernames("scraps"));
  await run("Zennの執筆者の本とスクラップ", ["book_author", "scrap_author"]);

  if (failed.size > 0) {
    throw new CommandError(
      `読めない単位がありました。同じコマンドで、残りを読み直してください。\n${[...failed].join("\n")}`,
    );
  }
  finishRound(db, round, now());
  printSummary(db);
}
