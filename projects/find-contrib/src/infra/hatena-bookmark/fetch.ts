/**
 * 選んだサービスの記事の、はてなブックマークの件数を取得するコマンド。
 * node src/infra/hatena-bookmark/fetch.ts --service qiita --month 2026-11
 * --targetを付けると、対象の記事だけを取得したデータベースでも動く。
 * 読む範囲は、どちらもデータベースにある期間の記事すべて。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の引数」
 * @see ./fetch.test.ts
 */
import { parseArgs } from "node:util";

import { createClient } from "../common/client.ts";
import { CommandError, runCommand } from "../common/command.ts";
import { databasePath, openDatabase, readDatabase } from "../common/database.ts";
import {
  parsePeriod,
  parseRefresh,
  periodOptions,
  refreshOptions,
  resolveRange,
} from "../common/period.ts";
import { readTarget } from "../common/target.ts";
import { devToSource } from "../dev-to/source.ts";
import { qiitaSource } from "../qiita/source.ts";
import { zennSource } from "../zenn/source.ts";
import { countBookmarks } from "./count.ts";

const SOURCES = [zennSource, qiitaSource, devToSource];

await runCommand(async () => {
  const { values } = parseArgs({
    options: {
      ...periodOptions,
      ...refreshOptions,
      service: { type: "string" },
      target: { type: "string" },
    },
  });
  const source = SOURCES.find(({ service }) => service === values.service);
  if (!source) {
    const names = SOURCES.map(({ service }) => service).join("、");
    throw new CommandError(`--serviceに、${names}のどれかを指定してください。`);
  }
  const period = parsePeriod(values, new Date());
  const refreshBefore = parseRefresh(values.refresh, new Date());
  const target = values.target === undefined ? null : await readTarget(values.target);

  const command = source.fetchCommand(period, target);
  const articleDatabase = databasePath(source.service);
  const articles = readDatabase(articleDatabase, command);
  const { range } = resolveRange(period, source.coverage(articles, target), command);
  articles.close();

  const count = await countBookmarks({
    db: openDatabase(databasePath("hatena-bookmark"), new URL("./schema.sql", import.meta.url)),
    articleDatabase,
    // 公式の文書が、繰り返すときは数秒の間隔をあけるよう頼んでいる。
    client: createClient({ requestsPerSecond: 1 / 3 }),
    range,
    refreshBefore,
  });
  console.log(`はてなブックマーク: ${count}件の記事の件数を読みました`);
});
