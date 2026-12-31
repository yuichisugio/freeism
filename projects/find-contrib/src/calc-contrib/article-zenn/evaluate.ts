/**
 * zenn.dbとhatena-bookmark.dbを読んで、Zennの記事の点を付ける。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「取得とデータベース」「評価」
 * @see ./evaluate.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { CommandError } from "../../infra/common/command.ts";
import { readDatabase } from "../../infra/common/database.ts";
import { type Period, resolveRange, type TimeRange } from "../../infra/common/period.ts";
import type { Target } from "../../infra/common/target.ts";
import { coveredMonth, unfinishedUnits } from "../../infra/common/units.ts";
import { ORIGIN } from "../../infra/zenn/api.ts";
import { type Article, articleContributions } from "../common/article.ts";
import type { Contribution } from "../common/contribution.ts";
import config from "./config.json" with { type: "json" };

const ZENN_COMMAND = "node src/infra/zenn/fetch.ts --all";

/** 期間を、取得のコマンドの引数にする。 */
function periodArguments(period: Period): string {
  if (period.all) return "--all";
  const { from, to } = period;
  return from === to ? `--month ${from}` : `--from ${from} --to ${to}`;
}

// --------------------------------------------------
// 始める前の確認
// --------------------------------------------------

/** トピックを読み終えていなければ、エラーにする。 */
function checkTopics(db: DatabaseSync, topics: string[], command: string): void {
  const unfinished = unfinishedUnits(db, "topic", topics);
  if (unfinished.length === 0) return;
  throw new CommandError(
    `読んでいないトピックがあります: ${unfinished.join("、")}\n先に取得してください: ${command}`,
  );
}

/**
 * 記事が1件もないトピックがあれば、表示する。
 * 名前の間違いに気づけるようにするもので、本当に0件のこともあるため、止めない。
 */
function warnEmptyTopics(db: DatabaseSync, topics: string[]): void {
  const empty = db
    .prepare("SELECT value FROM json_each(?) WHERE value NOT IN (SELECT topic FROM article_topics)")
    .all(JSON.stringify(topics))
    .map((row) => row.value as string);
  if (empty.length === 0) return;
  console.log(`記事が1件もないトピックがあります: ${empty.join("、")}。名前を確かめてください。`);
}

/**
 * はてなブックマークのデータベースをhatenaの名前でつなぐ。
 * 期間の記事に件数のないものがあれば、エラーにする。
 */
function attachBookmarks(
  db: DatabaseSync,
  bookmarkDatabase: string,
  range: TimeRange,
  period: Period,
): void {
  const command = `node src/infra/hatena-bookmark/fetch.ts ${periodArguments(period)}`;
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
  { range, topics, withBookmarks }: { range: TimeRange; topics: string[]; withBookmarks: boolean },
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
      userUrl: `${ORIGIN}/${username}`,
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
 * 期間に公開した記事の貢献と、使った最後の月を返す。
 * データが足りなければ、足りないものと取得のコマンドを表示するエラーを投げる。
 */
export function evaluateZenn({
  zennDatabase,
  bookmarkDatabase,
  period,
  target,
}: {
  zennDatabase: string;
  /** nullなら、いいねだけで計算する。 */
  bookmarkDatabase: string | null;
  period: Period;
  target: Target | null;
}): { contributions: Contribution[]; lastMonth: string } {
  // targetがあれば、トピックも読むように、--targetを付けた取得を案内する。
  const command = target ? `${ZENN_COMMAND} --target {対象のファイル}` : ZENN_COMMAND;
  const db = readDatabase(zennDatabase, command);
  try {
    const covered = coveredMonth(db);
    const range = resolveRange(period, covered, command);
    // 取得と同じく、トピックは小文字で比べる。
    const topics = target?.zennTopics.map((topic) => topic.toLowerCase()) ?? [];
    checkTopics(db, topics, command);
    warnEmptyTopics(db, topics);
    if (bookmarkDatabase !== null) attachBookmarks(db, bookmarkDatabase, range, period);

    const articles = readArticles(db, {
      range,
      topics,
      withBookmarks: bookmarkDatabase !== null,
    });
    return {
      contributions: articleContributions(articles, {
        service: "zenn",
        config: config.article,
        target,
      }),
      // 全期間は、resolveRangeを通ればcoveredがある。
      lastMonth: period.all ? covered! : period.to,
    };
  } finally {
    db.close();
  }
}
