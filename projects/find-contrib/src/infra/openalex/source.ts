/**
 * 取得した文献と引用を、評価のために読む。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「OpenAlex」
 * @see ./crawl.test.ts
 */
import { readFileSync } from "node:fs";

import { CommandError } from "../common/command.ts";
import { readDatabase } from "../common/database.ts";
import { worksPath } from "./store.ts";
import { decodeWorks, type Works } from "./works.ts";

/** 取得したスナップショット。 */
export type Snapshot = {
  /** スナップショットの日付（YYYY-MM-DD）。 */
  date: string;
  /** 読み終えたファイルの数。 */
  files: number;
  /** 文献のIDの最大値。 */
  maxId: number;
  /** 文献を、ファイルの順に、初めから返す。 */
  works: () => Iterable<Works>;
};

/**
 * 取得したスナップショットを開く。
 * partialでなければ、読み終えていないファイルがあるとエラーを投げる。
 */
export function openSnapshot(database: string, partial: boolean): Snapshot {
  const db = readDatabase(database, "node src/infra/openalex/fetch.ts --all");
  const snapshot = db.prepare("SELECT date, files FROM snapshot").get() as
    | { date: string; files: number }
    | undefined;
  const files = db.prepare("SELECT name, max_id AS maxId FROM files ORDER BY name").all() as {
    name: string;
    maxId: number;
  }[];
  db.close();
  if (!snapshot || files.length === 0 || (!partial && files.length < snapshot.files)) {
    throw new CommandError(
      `取得が終わっていません（${files.length}/${snapshot?.files ?? "?"}ファイル）。\n` +
        "node src/infra/openalex/fetch.ts --all を、もう一度動かしてください。\n" +
        "読んだ分だけで試すときは、--partialを付けてください。",
    );
  }
  return {
    date: snapshot.date,
    files: files.length,
    maxId: files.reduce((max, file) => Math.max(max, file.maxId), 0),
    *works() {
      for (const { name } of files) yield decodeWorks(readFileSync(worksPath(database, name)));
    },
  };
}
