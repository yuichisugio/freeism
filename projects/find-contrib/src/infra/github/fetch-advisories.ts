/**
 * GitHubの公開された脆弱性の報告を取得するコマンド。
 * GITHUB_TOKEN=... node src/infra/github/fetch-advisories.ts
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の引数」
 * @see ./advisories.test.ts
 */
import { parseArgs } from "node:util";

import { createClient } from "../common/client.ts";
import { runCommand } from "../common/command.ts";
import { databasePath, openDatabase } from "../common/database.ts";
import { crawlAdvisories } from "./advisories.ts";
import { clientOptions } from "./api.ts";

await runCommand(async () => {
  // 引数はないため、書かれていればエラーにする。
  parseArgs({ options: {} });
  await crawlAdvisories({
    client: createClient(clientOptions(process.env.GITHUB_TOKEN, 1)),
    db: openDatabase(databasePath("github"), new URL("./schema.sql", import.meta.url)),
  });
});
