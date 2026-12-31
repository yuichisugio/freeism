/**
 * サービスごとのSQLiteのデータベースを開いて、書き込む。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「取得とデータベース」
 * @see ./database.test.ts
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { fileURLToPath } from "node:url";

import { CommandError } from "./command.ts";

/** ほかの接続の書き込みが終わるのを待つ時間。 */
const OPTIONS = { timeout: 10_000 };
const COMMON_SCHEMA = new URL("./schema.sql", import.meta.url);

// --------------------------------------------------
// 開く
// --------------------------------------------------

/** サービスのデータベースの場所（src/infra/{service}/results/{service}.db）を返す。 */
export function databasePath(service: string): string {
  return fileURLToPath(new URL(`../${service}/results/${service}.db`, import.meta.url));
}

/**
 * 取得のために開く。
 * フォルダを作り、共通の表とschemaの表を用意する。
 */
export function openDatabase(path: string, schema: URL): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path, OPTIONS);
  for (const file of [COMMON_SCHEMA, schema]) db.exec(readFileSync(file, "utf8"));
  return db;
}

/**
 * 評価のために読み取り専用で開く。
 * データベースがなければ、取得のcommandを案内する。
 */
export function readDatabase(path: string, command: string): DatabaseSync {
  if (!existsSync(path)) {
    throw new CommandError(`データベースがありません: ${path}\n先に取得してください: ${command}`);
  }
  return new DatabaseSync(path, { ...OPTIONS, readOnly: true });
}

// --------------------------------------------------
// 読む
// --------------------------------------------------

/**
 * namesのうち、queryの結果にないものを返す。
 * queryは、名前の列を1つだけ返すSELECTで、コードに書いたものを渡す。
 */
export function namesNotIn(db: DatabaseSync, names: string[], query: string): string[] {
  return db
    .prepare(`SELECT value FROM json_each(?) WHERE value NOT IN (${query})`)
    .all(JSON.stringify(names))
    .map((row) => row.value as string);
}

// --------------------------------------------------
// 書き込む
// --------------------------------------------------

/**
 * runの書き込みを1つのトランザクションにする。
 * runが投げたら、すべて取り消して、そのまま投げる。
 */
export function transaction<T>(db: DatabaseSync, run: () => T): T {
  // 読んでから書く処理がほかの接続とぶつからないように、始めに書き込みの権利を取る。
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = run();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    // ディスクの不足などでは、SQLiteが先に取り消していることがある。
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

/**
 * 行を保存し、同じ主キーの行があれば置き換える。
 * 表と列の名前は、コードに書いたものを渡す。
 */
export function upsert(db: DatabaseSync, table: string, row: Record<string, SQLInputValue>): void {
  const columns = Object.keys(row);
  db.prepare(
    `INSERT OR REPLACE INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
  ).run(...Object.values(row));
}
