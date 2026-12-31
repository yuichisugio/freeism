/**
 * アイテムを保存する。
 *
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { upsert } from "../common/database.ts";
import type { StoreItem } from "./api.ts";

/**
 * アイテムを保存する。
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
    publisher_name: item.publisherName,
    official_site: item.officialSite,
    fetched_at: fetchedAt,
  });
}
