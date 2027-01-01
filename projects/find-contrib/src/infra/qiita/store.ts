/**
 * 応答から残す項目を選んで保存する。
 * 本文、表示名、自己紹介は、ここで捨てる。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の決まり」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { upsert } from "../common/database.ts";
import { toUtc } from "../common/period.ts";
import type { QiitaItem } from "./api.ts";

/**
 * 記事と、そのタグと執筆者を保存する。
 * トランザクションの中で呼ぶ。
 */
export function saveItems(db: DatabaseSync, items: QiitaItem[], fetchedAt: string): void {
  const deleteTopics = db.prepare("DELETE FROM article_topics WHERE article_id = ?");
  for (const item of items) {
    upsert(db, "articles", {
      id: item.id,
      url: item.url,
      title: item.title,
      username: item.user.id,
      user_id: item.user.permanent_id,
      organization: item.organization_url_name,
      slide: Number(item.slide),
      published_at: toUtc(item.created_at),
      updated_at: toUtc(item.updated_at),
      liked_count: item.likes_count,
      stocks_count: item.stocks_count,
      comments_count: item.comments_count,
      fetched_at: fetchedAt,
    });
    // 読み直した記事から外れたタグを残さない。
    deleteTopics.run(item.id);
    for (const { name } of item.tags) {
      upsert(db, "article_topics", { article_id: item.id, topic: name.toLowerCase() });
    }
    upsert(db, "authors", {
      username: item.user.id,
      // 書いていないユーザーは、nullか空の文字列になる。
      github_username: item.user.github_login_name || null,
    });
  }
}
