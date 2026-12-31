/**
 * GitHubの公開された脆弱性の報告を取得するコマンド。
 * GITHUB_TOKEN=... node src/infra/github/fetch-advisories.ts [--refresh 2027-01-05]
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の引数」
 * @see ./advisories.test.ts
 */
import { parseArgs } from "node:util";

import { createClient } from "../common/client.ts";
import { runCommand } from "../common/command.ts";
import { databasePath, openDatabase } from "../common/database.ts";
import { parseRefresh, refreshOptions } from "../common/period.ts";
import { crawlAdvisories } from "./advisories.ts";
import { clientOptions } from "./api.ts";

await runCommand(async () => {
  const { values } = parseArgs({ options: refreshOptions });
  const refreshBefore = parseRefresh(values.refresh, new Date());
  await crawlAdvisories({
    client: createClient(clientOptions(process.env.GITHUB_TOKEN, 1)),
    db: openDatabase(databasePath("github"), new URL("./schema.sql", import.meta.url)),
    refreshBefore,
  });
});
