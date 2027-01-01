/**
 * Chromeウェブストアのアイテムを取得するコマンド。
 * node src/infra/chrome-web-store/fetch.ts --all [--target target.json]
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
import { crawlChromeWebStore } from "./crawl.ts";

await runCommand(async () => {
  const { values } = parseArgs({
    options: { ...periodOptions, ...refreshOptions, target: { type: "string" } },
  });
  const period = parsePeriod(values, new Date());
  const refreshBefore = parseRefresh(values.refresh, new Date());
  if (!period.all && values.refresh === undefined) {
    throw new CommandError(
      "Chromeウェブストアは月を指定して読めません。--allを指定してください。\n" +
        "取得した月の数を新しくするときは、--refreshも指定してください。",
    );
  }
  const target = values.target === undefined ? undefined : await readTarget(values.target);
  const invalid = target?.chromeExtensions.filter((id) => !/^[a-p]{32}$/.test(id)) ?? [];
  if (invalid.length > 0) {
    throw new CommandError(
      `chromeExtensionsには、a〜pの32文字のIDを書いてください: ${invalid.join("、")}`,
    );
  }

  await crawlChromeWebStore({
    db: openDatabase(databasePath("chrome-web-store"), new URL("./schema.sql", import.meta.url)),
    client: createClient({ requestsPerSecond: 14 }),
    ids: target?.chromeExtensions,
    months: period.all ? undefined : period,
    refreshBefore,
  });
});
