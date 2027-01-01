/**
 * 取得済みのデータを取り込むコマンドで共通の、引数とCSVの行の読み方。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「取得済みのデータの取り込み」
 */
import type { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";

import { CommandError } from "./command.ts";
import { readCsv } from "./csv.ts";
import { transaction } from "./database.ts";

/** 1つのトランザクションで保存する行の数。 */
const BATCH_SIZE = 1000;

/** APIの件数より少なくてもよい割合。 */
export const MISSING_TOLERANCE = 0.01;

/** CSVの1行。 */
export type Row = Record<string, string>;

/**
 * filesの名前の引数と、--fetched-atを読む。
 * 1つでもなければ、エラーを投げる。
 */
export function parseImportArguments<Name extends string>(
  files: Name[],
): Record<Name, string> & { fetchedAt: Date } {
  const names = [...files, "fetched-at"];
  const { values } = parseArgs({
    options: Object.fromEntries(names.map((name) => [name, { type: "string" as const }])),
  });
  if (names.some((name) => !values[name])) {
    const list = names.map((name) => `--${name}`).join("、");
    throw new CommandError(`${list}を、すべて指定してください。`);
  }

  const written = values["fetched-at"] as string;
  const fetchedAt = new Date(written);
  if (Number.isNaN(fetchedAt.getTime())) {
    throw new CommandError(`--fetched-atを日時として読めません: ${written}`);
  }
  return { ...(values as Record<Name, string>), fetchedAt };
}

/** CSVの行を1つずつsaveに渡し、1,000行ごとにまとめて保存する。 */
export async function saveRows(
  db: DatabaseSync,
  path: string,
  save: (row: Row) => void,
): Promise<void> {
  let batch: Row[] = [];
  /** たまった行を保存する。 */
  const flush = () => {
    transaction(db, () => batch.forEach(save));
    batch = [];
  };
  for await (const row of readCsv(path)) {
    batch.push(row);
    if (batch.length === BATCH_SIZE) flush();
  }
  flush();
}
