/**
 * 応答から残す項目を選んで保存する。
 * 記事の説明と表示名は、ここで捨てる。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の決まり」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { upsert } from "../common/database.ts";
import type { DevToArticle } from "./api.ts";

/**
 * 記事と、そのタグと執筆者を保存する。
 * トランザクションの中で呼ぶ。
 */
export function saveArticles(db: DatabaseSync, articles: DevToArticle[], fetchedAt: string): void {
  const deleteTopics = db.prepare("DELETE FROM article_topics WHERE article_id = ?");
  for (const article of articles) {
    const { username, github_username: githubUsername } = article.user;
    upsert(db, "articles", {
      id: article.id,
      url: article.url,
      title: article.title,
      username,
      published_at: article.published_at,
      liked_count: article.public_reactions_count,
      fetched_at: fetchedAt,
    });
    // 読み直した記事から外れたタグを残さない。
    deleteTopics.run(article.id);
    for (const tag of article.tag_list) {
      upsert(db, "article_topics", { article_id: article.id, topic: tag.toLowerCase() });
    }
    upsert(db, "authors", { username, github_username: githubUsername || null });
  }
}
