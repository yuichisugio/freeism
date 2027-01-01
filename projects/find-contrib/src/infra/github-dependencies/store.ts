/**
 * 取得したスター数と依存を保存する。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「スター数と依存」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { upsert } from "../common/database.ts";
import type { Dependency } from "./source.ts";

/**
 * リポジトリを保存し、そのリポジトリの依存をすべて入れ替える。
 * writtenNameは、対象のファイルに書かれた名前。
 * トランザクションの中で呼ぶ。
 */
export function saveRepository(
  db: DatabaseSync,
  writtenName: string,
  { id, name, stars }: { id: string; name: string; stars: number },
  dependencies: Omit<Dependency, "source">[],
  fetchedAt: string,
): void {
  upsert(db, "repositories", { id, name, stars, fetched_at: fetchedAt });
  for (const each of [writtenName, name]) {
    upsert(db, "repository_names", { name: each.toLowerCase(), repository_id: id });
  }
  db.prepare("DELETE FROM dependencies WHERE repository_id = ?").run(id);
  for (const dependency of dependencies) {
    upsert(db, "dependencies", { repository_id: id, ...dependency });
  }
}
