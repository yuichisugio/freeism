/**
 * Open Collectiveの寄付を取得するコマンド。
 * node src/infra/open-collective/fetch.ts --month 2026-11
 * --targetを付けても、読む範囲は同じ。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の引数」
 */
import { parseArgs } from "node:util";

import { createClient } from "../common/client.ts";
import { runCommand } from "../common/command.ts";
import { databasePath, openDatabase } from "../common/database.ts";
import { parsePeriod, periodOptions } from "../common/period.ts";
import { clientOptions } from "./api.ts";
import { crawlOpenCollective } from "./crawl.ts";

await runCommand(async () => {
  const { values } = parseArgs({ options: { ...periodOptions, target: { type: "string" } } });
  const period = parsePeriod(values, new Date());

  await crawlOpenCollective({
    db: openDatabase(databasePath("open-collective"), new URL("./schema.sql", import.meta.url)),
    client: createClient(clientOptions(process.env.OPENCOLLECTIVE_TOKEN)),
    period,
  });
});
