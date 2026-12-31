/**
 * 公開中のアイテムを保存し、なくなったものを消す。
 *
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { upsert } from "../common/database.ts";
import type { StoreItem } from "./api.ts";

/** メールアドレスの形。 */
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;

/**
 * アイテムを保存する。
 * 連絡先を残さないため、メールアドレスの表示名は空にする。
 * トランザクションの中で呼ぶ。
 */
export function saveItem(db: DatabaseSync, item: StoreItem, fetchedAt: string): void {
  upsert(db, "items", {
    id: item.id,
    type: item.type,
    name: item.name,
    category: item.category,
    users: item.users,
    rating_average: item.ratingAverage,
    rating_count: item.ratingCount,
    published_at: item.publishedAt,
    updated_at: item.updatedAt,
    publisher_id: item.publisherId,
    publisher_name: EMAIL.test(item.publisherName) ? "" : item.publisherName,
    official_site: item.officialSite,
    fetched_at: fetchedAt,
  });
}

/**
 * 見られなくなったアイテムを消す。
 * 前に読んだあとで削除されたものを、順位に残さないため。
 */
export function deleteItem(db: DatabaseSync, id: string): void {
  db.prepare("DELETE FROM items WHERE id = ?").run(id);
}
