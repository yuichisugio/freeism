/**
 * Zennの記事、本、スクラップを取得するコマンド。
 * node src/infra/zenn/fetch.ts --all [--target target.json]
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の引数」
 * @see ./fetch.test.ts
 */
import { parseArgs } from "node:util";

import { createClient } from "../common/client.ts";
import { CommandError, runCommand } from "../common/command.ts";
import { databasePath, openDatabase } from "../common/database.ts";
import { parsePeriod, parseRefresh, periodOptions, refreshOptions } from "../common/period.ts";
import { readTarget } from "../common/target.ts";
import { crawlZenn } from "./crawl.ts";

await runCommand(async () => {
  const { values } = parseArgs({
    options: { ...periodOptions, ...refreshOptions, target: { type: "string" } },
  });
  const period = parsePeriod(values, new Date());
  const refreshBefore = parseRefresh(values.refresh, new Date());
  if (!period.all && values.refresh === undefined) {
    throw new CommandError(
      "Zennは月を指定して読めません。--allを指定してください。\n" +
        "取得した月の数を新しくするときは、--refreshも指定してください。",
    );
  }
  const target = values.target === undefined ? undefined : await readTarget(values.target);

  await crawlZenn({
    db: openDatabase(databasePath("zenn"), new URL("./schema.sql", import.meta.url)),
    client: createClient({ requestsPerSecond: 6 }),
    topics: target?.zennTopics ?? [],
    months: period.all ? undefined : period,
    refreshBefore,
  });
});
