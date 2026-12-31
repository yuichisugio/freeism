/**
 * 応答から残す項目を選んで保存する。
 * 本文と表示名は、ここで捨てる。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の決まり」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { upsert } from "../common/database.ts";
import { toUtc } from "../common/period.ts";
import { addUnits } from "../common/units.ts";
import { ORIGIN, type ZennArticle } from "./api.ts";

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
