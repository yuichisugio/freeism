/**
 * Qiitaの記事を取得するコマンド。
 * node src/infra/qiita/fetch.ts --month 2026-11
 * --targetを付けても、読む範囲は同じ。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の引数」
 * @see ./fetch.test.ts
 */
import { parseArgs } from "node:util";

import { createClient } from "../common/client.ts";
import { CommandError, runCommand } from "../common/command.ts";
import { databasePath, openDatabase } from "../common/database.ts";
import { parsePeriod, parseRefresh, periodOptions, refreshOptions } from "../common/period.ts";
import { authorization, quotaResetAt } from "./api.ts";
import { crawlQiita } from "./crawl.ts";

await runCommand(async () => {
  const { values } = parseArgs({
    options: { ...periodOptions, ...refreshOptions, target: { type: "string" } },
  });
  const period = parsePeriod(values, new Date());
  const refreshBefore = parseRefresh(values.refresh, new Date());
  const token = process.env.QIITA_TOKEN;
  if (period.all && !token) {
    throw new CommandError("全期間を読むには、環境変数のQIITA_TOKENが必要です。");
  }

  await crawlQiita({
    db: openDatabase(databasePath("qiita"), new URL("./schema.sql", import.meta.url)),
    client: createClient({
      requestsPerSecond: 1,
      headers: authorization(token),
      resumeAt: quotaResetAt,
    }),
    period,
    refreshBefore,
  });
});
