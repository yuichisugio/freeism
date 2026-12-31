/**
 * Open Collectiveの寄付と管理者を取得するコマンド。
 * node src/infra/open-collective/fetch.ts --month 2026-11 [--target target.json]
 * --targetを付けると、openCollectiveの寄付先だけを読む。空なら、付けないときと同じ。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の引数」
 */
import { parseArgs } from "node:util";

import { createClient } from "../common/client.ts";
import { runCommand } from "../common/command.ts";
import { databasePath, openDatabase } from "../common/database.ts";
import { parsePeriod, parseRefresh, periodOptions, refreshOptions } from "../common/period.ts";
import { readTarget } from "../common/target.ts";
import { clientOptions } from "./api.ts";
import { crawlOpenCollective } from "./crawl.ts";

await runCommand(async () => {
  const { values } = parseArgs({
    options: { ...periodOptions, ...refreshOptions, target: { type: "string" } },
  });
  const period = parsePeriod(values, new Date());
  const refreshBefore = parseRefresh(values.refresh, new Date());
  const target = values.target === undefined ? undefined : await readTarget(values.target);

  await crawlOpenCollective({
    db: openDatabase(databasePath("open-collective"), new URL("./schema.sql", import.meta.url)),
    client: createClient(clientOptions(process.env.OPENCOLLECTIVE_TOKEN)),
    period,
    target,
    refreshBefore,
  });
});
