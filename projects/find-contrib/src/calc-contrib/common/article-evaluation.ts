/**
 * 記事のデータベースとhatena-bookmark.dbを読んで、記事の点を付ける。
 * サービスごとの評価のフォルダが、違うところだけを渡して使う。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「取得とデータベース」「評価」
 * @see ../article-zenn/evaluate.test.ts
 * @see ../article-qiita/evaluate.test.ts
 * @see ../article-dev-to/evaluate.test.ts
 */
import type { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import type { ArticleSource } from "../../infra/common/article-source.ts";
import { CommandError } from "../../infra/common/command.ts";
import { databasePath, readDatabase } from "../../infra/common/database.ts";
import {
  parsePeriod,
  type Period,
  periodArguments,
  periodLabel,
  periodOptions,
  resolveRange,
  type TimeRange,
} from "../../infra/common/period.ts";
import { readTarget, type Target } from "../../infra/common/target.ts";
import { type Article, articleContributions } from "./article.ts";
import type { Contribution } from "./contribution.ts";
import { writeResults } from "./output.ts";
import { accountPerson } from "./ranking.ts";

/** サービスごとに違うところ。 */
export type ArticleEvaluation = {
  source: ArticleSource;
  /** 対象のファイルの、トピックかタグの項目。 */
  topicItem: "zennTopics" | "qiitaTags" | "devToTags";
  config: { max: number; half: number };
  /**
   * まだ読んでいないトピックを返す。
   * 記事と一緒にタグが分かるサービスは、省く。
   */
  unreadTopics?: (db: DatabaseSync, topics: string[]) => string[];
};

// --------------------------------------------------
// 始める前の確認
// --------------------------------------------------

/**
 * 記事が1件もないトピックかタグがあれば、表示する。
 * 名前の間違いに気づけるようにするもので、本当に0件のこともあるため、止めない。
 */
function warnEmptyTopics(db: DatabaseSync, topics: string[], topicItem: string): void {
  const empty = db
    .prepare("SELECT value FROM json_each(?) WHERE value NOT IN (SELECT topic FROM article_topics)")
    .all(JSON.stringify(topics))
    .map((row) => row.value as string);
  if (empty.length === 0) return;
  console.log(`${topicItem}に、記事が1件もない名前があります: ${empty.join("、")}`);
}

/**
 * はてなブックマークのデータベースをhatenaの名前でつなぐ。
 * 期間の記事に件数のないものがあれば、エラーにする。
 */
function attachBookmarks(
  db: DatabaseSync,
  bookmarkDatabase: string,
  range: TimeRange,
  command: string,
): void {
  // ATTACHの前に、データベースがあることを確かめる。
  readDatabase(bookmarkDatabase, command).close();
  db.prepare("ATTACH DATABASE ? AS hatena").run(bookmarkDatabase);

  const { missing } = db
    .prepare(
      `SELECT COUNT(*) AS missing FROM articles
       WHERE published_at >= ? AND published_at < ? AND url NOT IN (SELECT url FROM hatena.bookmarks)`,
    )
    .get(range.since, range.until) as { missing: number };
  if (missing > 0) {
    throw new CommandError(
      `はてなブックマークの件数がない記事が${missing}件あります。\n先に取得してください: ${command}`,
    );
  }
}

// --------------------------------------------------
// 記事の読み取り
// --------------------------------------------------

/** 期間の記事を、公開した順に読む。 */
function* readArticles(
  db: DatabaseSync,
  {
    origin,
    range,
    topics,
    withBookmarks,
  }: { origin: string; range: TimeRange; topics: string[]; withBookmarks: boolean },
): Generator<Article> {
  const reactions = withBookmarks ? "a.liked_count + b.count" : "a.liked_count";
  const bookmarks = withBookmarks ? "LEFT JOIN hatena.bookmarks b ON b.url = a.url" : "";
  const rows = db
    .prepare(
      `SELECT a.url, a.title, a.username, a.published_at, authors.github_username,
         ${reactions} AS reactions,
         EXISTS (
           SELECT 1 FROM article_topics t
           WHERE t.article_id = a.id AND t.topic IN (SELECT value FROM json_each(?))
         ) AS has_topic
       FROM articles a LEFT JOIN authors USING (username) ${bookmarks}
       WHERE a.published_at >= ? AND a.published_at < ?
       ORDER BY a.published_at, a.id`,
    )
    .iterate(JSON.stringify(topics), range.since, range.until);

  for (const row of rows) {
    const username = row.username as string;
    yield {
      url: row.url as string,
      title: row.title as string,
      user: username,
      userId: null,
      userUrl: `${origin}/${username}`,
      github: row.github_username as string | null,
      publishedAt: row.published_at as string,
      reactions: row.reactions as number,
      hasTopic: Boolean(row.has_topic),
    };
  }
}

// --------------------------------------------------
// 評価
// --------------------------------------------------

/**
 * 期間に公開した記事の貢献と、表示する期間を返す。
 * データが足りなければ、足りないものと取得のコマンドを表示するエラーを投げる。
 */
export function evaluateArticles(
  { source, topicItem, config, unreadTopics = () => [] }: ArticleEvaluation,
  {
    database,
    bookmarkDatabase,
    period,
    target,
  }: {
    database: string;
    /** nullなら、いいねだけで計算する。 */
    bookmarkDatabase: string | null;
    period: Period;
    target: Target | null;
  },
): { contributions: Contribution[]; label: string } {
  if (target && target[topicItem].length === 0 && target.keywords.length === 0) {
    console.log(`対象のファイルの${topicItem}とkeywordsが空のため、0件になります。`);
    return { contributions: [], label: periodLabel(period) };
  }

  const { service, origin } = source;
  const command = source.fetchCommand(period, target);
  const db = readDatabase(database, command);
  try {
    const { range, label } = resolveRange(period, source.coverage(db, target), command);
    // 取得と同じく、トピックとタグは小文字で比べる。
    const topics = target?.[topicItem].map((topic) => topic.toLowerCase()) ?? [];
    const unread = unreadTopics(db, topics);
    if (unread.length > 0) {
      throw new CommandError(
        `読んでいないトピックがあります: ${unread.join("、")}\n先に取得してください: ${command}`,
      );
    }
    warnEmptyTopics(db, topics, topicItem);
    if (bookmarkDatabase !== null) {
      const targetOption = target ? " --target {対象のファイル}" : "";
      const options = `--service ${service} ${periodArguments(period)}${targetOption}`;
      const bookmarkCommand = `node src/infra/hatena-bookmark/fetch.ts ${options}`;
      attachBookmarks(db, bookmarkDatabase, range, bookmarkCommand);
    }

    const withBookmarks = bookmarkDatabase !== null;
    const articles = readArticles(db, { origin, range, topics, withBookmarks });
    return { contributions: articleContributions(articles, { service, config, target }), label };
  } finally {
    db.close();
  }
}

/** 記事の評価のコマンドの本体。 */
export async function runArticleEvaluation(
  evaluation: ArticleEvaluation,
  results: URL,
): Promise<void> {
  const { source } = evaluation;
  const { values } = parseArgs({
    options: {
      ...periodOptions,
      target: { type: "string" },
      "criterion-id": { type: "string" },
      "without-bookmarks": { type: "boolean" },
    },
  });
  const { contributions, label } = evaluateArticles(evaluation, {
    database: databasePath(source.service),
    bookmarkDatabase: values["without-bookmarks"] ? null : databasePath("hatena-bookmark"),
    period: parsePeriod(values, new Date()),
    target: values.target === undefined ? null : await readTarget(values.target),
  });
  await writeResults(fileURLToPath(results), contributions, {
    folder: `article-${source.service}`,
    kinds: ["article"],
    personOf: accountPerson,
    criterionId: values["criterion-id"],
    period: label,
  });
}
