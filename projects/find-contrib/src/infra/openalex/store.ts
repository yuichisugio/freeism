/**
 * 文献のファイルを置き、読み終えたファイルを記録する。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「OpenAlex」
 * @see ./crawl.test.ts
 */
import { mkdirSync, rmSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { dirname, join } from "node:path";

import { openDatabase, transaction } from "../common/database.ts";

/** データベースの隣の、文献のファイルの場所を返す。 */
export const worksPath = (database: string, name: string): string =>
  join(dirname(database), "works", `${name}.zst`);

/**
 * スナップショットの取得のために開く。
 * 前と違うスナップショットなら、前に読んだものをすべて消して、初めから読む。
 * 2つのスナップショットのファイルを混ぜると、同じ文献が2回入るため。
 */
export function openStore(path: string, date: string, files: number): DatabaseSync {
  const db = openDatabase(path, new URL("./schema.sql", import.meta.url));
  const works = dirname(worksPath(path, ""));
  if (db.prepare("SELECT date FROM snapshot").get()?.date !== date) {
    rmSync(works, { recursive: true, force: true });
    transaction(db, () => {
      for (const table of ["snapshot", "files", "units"]) db.exec(`DELETE FROM ${table}`);
      db.prepare("INSERT INTO snapshot (date, files) VALUES (?, ?)").run(date, files);
    });
  }
  mkdirSync(works, { recursive: true });
  return db;
}
