/**
 * 取得済みのアイテムのCSVを、読み終えた単位として取り込む。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「クラウド環境での全件取得」
 * @see ./import-csv.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { CommandError } from "../common/command.ts";
import { readCsv } from "../common/csv.ts";
import { databasePath, transaction, upsert } from "../common/database.ts";
import { startRound, type Status } from "../common/units.ts";
import type { StoreItem } from "./api.ts";
import { deleteItem, saveItem } from "./store.ts";

/** 1つのトランザクションで保存する行の数。 */
const BATCH_SIZE = 1000;

/** CSVの1行。 */
type Row = Record<string, string>;

/** 空欄をnullにして、数を読む。 */
const toNumber = (value: string) => (value === "" ? null : Number(value));

/** CSVの行を、詳細ページから読んだときと同じ形にする。 */
function toItem(row: Row): StoreItem {
  return {
    id: row.item_id!,
    type: row.type as StoreItem["type"],
    name: row.name!,
    category: row.category || null,
    users: toNumber(row.users!),
    ratingAverage: toNumber(row.rating_average!),
    ratingCount: toNumber(row.rating_count!),
    publishedAt: row.first_published_at || row.updated_at!,
    updatedAt: row.updated_at!,
    publisherId: row.publisher_id!,
    publisherName: row.publisher_name!,
    // 主要な列だけのCSVには、この列がない。
    officialSite: row.official_site || null,
  };
}

/**
 * 公開中のアイテムと、中身がなかったIDのCSVを取り込む。
 * fetchedAtに始めた回の一部とし、その回ですでに読んだものは上書きしない。
 */
export async function importItems({
  db,
  items,
  unavailable,
  fetchedAt,
}: {
  db: DatabaseSync;
  /** 公開中のアイテムのCSVのパス。 */
  items: string;
  /** 中身がなかったIDのCSVのパス。 */
  unavailable: string;
  /** CSVの中身の取得を始めた日時。 */
  fetchedAt: Date;
}): Promise<void> {
  const time = fetchedAt.toISOString();
  const { startedAt } = startRound(db, fetchedAt);
  if (startedAt > time) {
    throw new CommandError(
      `CSVより後に始めた取得があるため、取り込みません: ${startedAt}\n` +
        "fetch.tsで続きを取得してください。\n" +
        `取得した分を捨ててよければ、次のファイルを消すと取り込めます: ${databasePath("chrome-web-store")}`,
    );
  }

  const isRead = db.prepare(
    "SELECT 1 FROM units WHERE kind = 'item' AND name = ? AND fetched_at >= ?",
  );
  /** まだ読んでいない行を、単位の記録と一緒に保存し、その件数を返す。 */
  async function importRows(path: string, status: Status, save: (row: Row) => void) {
    let count = 0;
    let batch: Row[] = [];
    /** たまった行を保存する。 */
    const flush = () => {
      transaction(db, () => {
        for (const row of batch) {
          const name = row.item_id!;
          if (isRead.get(name, startedAt)) continue;
          save(row);
          upsert(db, "units", { kind: "item", name, status, fetched_at: time });
          count++;
        }
      });
      batch = [];
    };
    for await (const row of readCsv(path)) {
      batch.push(row);
      if (batch.length === BATCH_SIZE) flush();
    }
    flush();
    return count;
  }

  const saved = await importRows(items, "done", (row) => saveItem(db, toItem(row), time));
  const gone = await importRows(unavailable, "unavailable", (row) => deleteItem(db, row.item_id!));
  console.log(`取り込みました。公開中${saved}件、中身なし${gone}件`);
}
