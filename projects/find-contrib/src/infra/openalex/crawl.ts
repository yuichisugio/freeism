/**
 * OpenAlexのスナップショットを、ファイルを単位にして読む。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「OpenAlex」
 * @see ./crawl.test.ts
 */
import { writeFile } from "node:fs/promises";

import type { Client } from "../common/client.ts";
import { upsert } from "../common/database.ts";
import { checkFailures, runUnits, unreadNamed } from "../common/units.ts";
import { readManifest, readWorks, type SnapshotFile } from "./api.ts";
import { openStore, worksPath } from "./store.ts";
import { encodeWorks, HIGH, type Ids } from "./works.ts";

/** 同時に読むファイルの数。1つのファイルで、大きいと約20MBを受け取る。 */
const CONCURRENCY = 8;

/** 一覧から、等間隔にcount個を選ぶ。 */
function sample(files: SnapshotFile[], count: number): SnapshotFile[] {
  const step = Math.max(files.length / count, 1);
  return files.filter((_, index) => Math.floor(index / step) !== Math.floor((index - 1) / step));
}

/** IDの最大値を返す。 */
function maxOf({ low, high }: Ids): number {
  let max = 0;
  for (let i = 0; i < low.length; i++) max = Math.max(max, high[i]! * HIGH + low[i]!);
  return max;
}

/**
 * まだ読んでいないファイルを読む。
 * countがあれば、その数だけを等間隔に選ぶ。
 */
export async function crawlWorks({
  database,
  client,
  count,
  now = () => new Date(),
}: {
  database: string;
  client: Client;
  count?: number;
  now?: () => Date;
}): Promise<void> {
  const { date, files } = await readManifest(client);
  const db = openStore(database, date, files.length);
  const targets = count === undefined ? files : sample(files, count);
  const byName = new Map(targets.map((file) => [file.name, file]));
  console.log(
    `${date}のスナップショットの、${files.length}ファイルのうち${targets.length}を読みます`,
  );

  const failed = await runUnits(db, {
    label: "文献",
    unread: unreadNamed(db, "file", [...byName.keys()]),
    concurrency: CONCURRENCY,
    now,
    fetch: async ({ name }) => {
      const works = await readWorks(client, byName.get(name)!);
      await writeFile(worksPath(database, name), encodeWorks(works));
      return {
        name,
        works: works.years.length,
        citations: works.references.low.length,
        max_id: maxOf(works.ids),
      };
    },
    save: (_unit, file) => {
      upsert(db, "files", file);
      return "done";
    },
  });
  checkFailures(failed);

  const total = db
    .prepare(
      "SELECT COUNT(*) AS files, SUM(works) AS works, SUM(citations) AS citations FROM files",
    )
    .get() as { files: number; works: number; citations: number };
  console.log(
    `OpenAlexの取得が終わりました。${total.files}ファイル、文献${total.works.toLocaleString()}件、参考文献${total.citations.toLocaleString()}件`,
  );
}
