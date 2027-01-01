/**
 * 取得済みの全件のCSVを、終わった回として取り込む。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「取得済みのデータの取り込み」
 * @see ./import-csv.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { CommandError } from "../common/command.ts";
import { databasePath, transaction, upsert } from "../common/database.ts";
import { saveRows } from "../common/import.ts";
import { toUtc } from "../common/period.ts";
import { finishRound, startRound } from "../common/units.ts";

/** 空欄をnullにして、日時を秒までのUTCにする。 */
const toTime = (value: string) => (value === "" ? null : toUtc(value));

/**
 * 記事、本、スクラップのCSVを取り込む。
 * 記事だけで評価できるように、取り込んだ分は終わった回とする。
 * CSVにないトピックとGitHub名などを続きから読めるように、同じ日時に始めた途中の回も作る。
 */
export async function importZenn({
  db,
  articles,
  books,
  scraps,
  fetchedAt,
}: {
  db: DatabaseSync;
  /** 記事のCSVのパス。 */
  articles: string;
  /** 本のCSVのパス。 */
  books: string;
  /** スクラップのCSVのパス。 */
  scraps: string;
  /** CSVの中身の取得を始めた日時。 */
  fetchedAt: Date;
}): Promise<void> {
  if (db.prepare("SELECT 1 FROM rounds").get()) {
    throw new CommandError(
      "すでに取得を始めたデータベースがあるため、取り込みません。\n" +
        `取得した分を捨ててよければ、次のファイルを消すと取り込めます: ${databasePath("zenn")}`,
    );
  }
  const time = fetchedAt.toISOString();
  /** 読み終えた単位。一覧の最初のページを読み終えたことにすると、続きのページも読まない。 */
  const units: Record<string, Set<string>> = {
    author: new Set(),
    publication: new Set(),
    book_page: new Set(["1"]),
    book_author: new Set(),
    scrap_page: new Set(["1"]),
    scrap_author: new Set(),
  };

  await saveRows(db, articles, (row) => {
    upsert(db, "articles", {
      id: Number(row.article_id),
      url: row.url!,
      title: row.title!,
      article_type: row.article_type!,
      username: row.username!,
      user_id: null,
      publication: row.publication || null,
      published_at: toUtc(row.published_at!),
      body_updated_at: null,
      liked_count: Number(row.liked_count),
      comments_count: null,
      bookmarked_count: null,
      body_letters_count: null,
      fetched_at: time,
    });
    units.author!.add(row.username!);
    if (row.publication) units.publication!.add(row.publication);
  });

  await saveRows(db, books, (row) => {
    upsert(db, "books", {
      id: Number(row.book_id),
      url: row.url!,
      title: row.title!,
      username: row.username!,
      price: Number(row.price),
      bestseller: Number(row.bestseller),
      published_at: toUtc(row.published_at!),
      body_updated_at: toTime(row.body_updated_at!),
      liked_count: Number(row.liked_count),
    });
    units.book_author!.add(row.username!);
  });

  await saveRows(db, scraps, (row) => {
    upsert(db, "scraps", {
      id: Number(row.scrap_id),
      url: row.url!,
      title: row.title!,
      username: row.username || null,
      publication: row.publication || null,
      topics: row.topics!,
      created_at: toUtc(row.created_at!),
      last_comment_created_at: toTime(row.last_comment_created_at!),
      closed: Number(row.closed),
      closed_at: toTime(row.closed_at!),
      archived: Number(row.archived),
      can_others_post: Number(row.can_others_post),
      comments_count: Number(row.comments_count),
      liked_count: Number(row.liked_count),
    });
    if (row.username) units.scrap_author!.add(row.username);
  });

  // 途中で止まったときに終わったことにしないように、すべて保存してから記録する。
  transaction(db, () => {
    for (const [kind, names] of Object.entries(units)) {
      for (const name of names) {
        upsert(db, "units", { kind, name, status: "done", fetched_at: time });
      }
    }
    finishRound(db, startRound(db, fetchedAt), fetchedAt);
    db.prepare("INSERT INTO rounds (started_at) VALUES (?)").run(time);
  });

  const { count } = db.prepare("SELECT COUNT(*) AS count FROM articles").get()!;
  console.log(
    `${count}件の記事を取り込みました。\n` +
      "トピックとGitHub名は、node src/infra/zenn/fetch.ts --all で続きから取得してください。",
  );
}
