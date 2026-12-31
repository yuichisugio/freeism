/**
 * dev.toの記事を取得するコマンド。
 * node src/infra/dev-to/fetch.ts --month 2026-11 [--target target.json]
 * --targetにdevToTagsがあれば、期間によらず、そのタグの全期間を読む。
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
import { clientOptions } from "./api.ts";
import { crawlDevTo } from "./crawl.ts";

await runCommand(async () => {
  const { values } = parseArgs({
    options: { ...periodOptions, ...refreshOptions, target: { type: "string" } },
  });
  const period = parsePeriod(values, new Date());
  const refreshBefore = parseRefresh(values.refresh, new Date());
  const target = values.target === undefined ? undefined : await readTarget(values.target);
  const scope = fetchScope(target, "devToTags", period);
  const key = process.env.DEV_TO_API_KEY;
  if (!scope.tags && !key) {
    throw new CommandError(
      "期間のすべての記事を読むには、環境変数のDEV_TO_API_KEYが必要です。\n" +
        "タグの記事だけなら、--targetのファイルにdevToTagsを書けば、キーがなくても読めます。",
    );
  }

  await crawlDevTo({
    db: openDatabase(databasePath("dev-to"), new URL("./schema.sql", import.meta.url)),
    client: createClient(clientOptions(key)),
    scope,
    refreshBefore,
  });
});
