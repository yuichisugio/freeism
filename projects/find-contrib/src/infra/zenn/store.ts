/**
 * 応答から残す項目を選んで保存する。
 * 本文、表示名、自己紹介、連絡先は、ここで捨てる。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の決まり」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { upsert } from "../common/database.ts";
import { toUtc } from "../common/period.ts";
import { addUnits } from "../common/units.ts";
import { ORIGIN, type ZennArticle, type ZennBook, type ZennScrap } from "./api.ts";

/**
 * 記事を保存し、出てきた執筆者とPublicationを単位に足す。
 * トランザクションの中で呼ぶ。
 */
export function saveArticles(db: DatabaseSync, articles: ZennArticle[], fetchedAt: string): void {
  for (const article of articles) {
    upsert(db, "articles", {
      id: article.id,
      url: `${ORIGIN}${article.path}`,
      title: article.title,
      article_type: article.article_type,
      username: article.user.username,
      user_id: article.user.id,
      publication: article.publication?.name ?? null,
      published_at: toUtc(article.published_at),
      body_updated_at: article.body_updated_at && toUtc(article.body_updated_at),
      liked_count: article.liked_count,
      comments_count: article.comments_count,
      bookmarked_count: article.bookmarked_count,
      body_letters_count: article.body_letters_count,
      fetched_at: fetchedAt,
    });
  }
  addUnits(db, "author", new Set(articles.map((article) => article.user.username)));
  addUnits(
    db,
    "publication",
    new Set(articles.flatMap((article) => article.publication?.name ?? [])),
  );
}

/** 執筆者のGitHub名を保存する。 */
export function saveAuthor(db: DatabaseSync, username: string, githubName: string | null): void {
  upsert(db, "authors", { username, github_username: githubName });
}

/**
 * 本を保存する。
 * トランザクションの中で呼ぶ。
 */
export function saveBooks(db: DatabaseSync, books: ZennBook[]): void {
  for (const book of books) {
    upsert(db, "books", {
      id: book.id,
      url: `${ORIGIN}${book.path}`,
      title: book.title,
      username: book.user!.username,
      price: book.price,
      bestseller: Number(book.bestseller),
      published_at: toUtc(book.published_at),
      body_updated_at: book.body_updated_at && toUtc(book.body_updated_at),
      liked_count: book.liked_count,
    });
  }
}

/**
 * スクラップを保存する。
 * トランザクションの中で呼ぶ。
 */
export function saveScraps(db: DatabaseSync, scraps: ZennScrap[]): void {
  for (const scrap of scraps) {
    upsert(db, "scraps", {
      id: scrap.id,
      url: `${ORIGIN}${scrap.path}`,
      title: scrap.title,
      username: scrap.user?.username ?? null,
      publication: scrap.publication?.name ?? null,
      topics: scrap.topics.map((topic) => topic.name).join(" "),
      created_at: toUtc(scrap.created_at),
      last_comment_created_at:
        scrap.last_comment_created_at && toUtc(scrap.last_comment_created_at),
      closed: Number(scrap.closed),
      closed_at: scrap.closed_at && toUtc(scrap.closed_at),
      archived: Number(scrap.archived),
      can_others_post: Number(scrap.can_others_post),
      comments_count: scrap.comments_count,
      liked_count: scrap.liked_count,
    });
  }
}
