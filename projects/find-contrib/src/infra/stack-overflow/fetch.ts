/**
 * Stack Overflowの質問と回答を取得するコマンド。
 * node src/infra/stack-overflow/fetch.ts --month 2026-11 [--target target.json]
 * --targetを付けると、期間によらず、stackOverflowTagsのタグの全期間を読む。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の引数」
 * @see ./fetch.test.ts
 */
import { parseArgs } from "node:util";

import { createClient } from "../common/client.ts";
import { CommandError, runCommand } from "../common/command.ts";
import { databasePath, openDatabase } from "../common/database.ts";
import { parsePeriod, parseRefresh, periodOptions, refreshOptions } from "../common/period.ts";
import { fetchScope, readTarget } from "../common/target.ts";
import { stopReason } from "./api.ts";
import { crawlStackOverflow } from "./crawl.ts";

await runCommand(async () => {
  const { values } = parseArgs({
    options: { ...periodOptions, ...refreshOptions, target: { type: "string" } },
  });
  const period = parsePeriod(values, new Date());
  const refreshBefore = parseRefresh(values.refresh, new Date());
  const target = values.target === undefined ? undefined : await readTarget(values.target);
  if (target?.stackOverflowTags.length === 0) {
    throw new CommandError("対象のファイルのstackOverflowTagsが空のため、読むものがありません。");
  }
  const scope = fetchScope(target, "stackOverflowTags", period);

  await crawlStackOverflow({
    db: openDatabase(databasePath("stack-overflow"), new URL("./schema.sql", import.meta.url)),
    client: createClient({ requestsPerSecond: 1, stopReason }),
    scope,
    key: process.env.STACK_EXCHANGE_KEY,
    refreshBefore,
  });
});
