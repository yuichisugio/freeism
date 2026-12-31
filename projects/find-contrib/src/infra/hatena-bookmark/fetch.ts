/**
 * Zennの記事のはてなブックマークの件数を取得するコマンド。
 * node src/infra/hatena-bookmark/fetch.ts --month 2026-11
 * --targetを付けても、読む範囲は同じ。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の引数」
 */
import { parseArgs } from "node:util";

import { createClient } from "../common/client.ts";
import { runCommand } from "../common/command.ts";
import { databasePath, openDatabase, readDatabase } from "../common/database.ts";
import { parsePeriod, periodOptions, resolveRange } from "../common/period.ts";
import { roundCoverage } from "../common/units.ts";
import { countBookmarks } from "./count.ts";

await runCommand(async () => {
  const { values } = parseArgs({ options: { ...periodOptions, target: { type: "string" } } });
  const period = parsePeriod(values, new Date());

  const command = "node src/infra/zenn/fetch.ts --all";
  const articleDatabase = databasePath("zenn");
  const articles = readDatabase(articleDatabase, command);
  const { range } = resolveRange(period, roundCoverage(articles), command);
  articles.close();

  const count = await countBookmarks({
    db: openDatabase(databasePath("hatena-bookmark"), new URL("./schema.sql", import.meta.url)),
    articleDatabase,
    client: createClient({ requestsPerSecond: 1 }),
    range,
  });
  console.log(`はてなブックマーク: ${count}件の記事の件数を読みました`);
});
