/**
 * 対象のリポジトリのスター数と依存を取得するコマンド。
 * GITHUB_TOKEN=... node src/infra/github-dependencies/fetch.ts --target target.json
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「スター数と依存」
 * @see ./crawl.test.ts
 */
import { parseArgs } from "node:util";

import { createClient } from "../common/client.ts";
import { CommandError, runCommand } from "../common/command.ts";
import { databasePath, openDatabase } from "../common/database.ts";
import { parseRefresh, refreshOptions } from "../common/period.ts";
import { readTarget } from "../common/target.ts";
import { clientOptions } from "./api.ts";
import { crawlGithubDependencies } from "./crawl.ts";

await runCommand(async () => {
  const { values } = parseArgs({ options: { ...refreshOptions, target: { type: "string" } } });
  if (values.target === undefined) {
    throw new CommandError("--targetで、対象のファイルを指定してください。");
  }
  const refreshBefore = parseRefresh(values.refresh, new Date());
  const { repositories } = await readTarget(values.target);
  if (repositories.length === 0) {
    throw new CommandError(`対象のファイルのrepositoriesを書いてください: ${values.target}`);
  }

  await crawlGithubDependencies({
    db: openDatabase(databasePath("github-dependencies"), new URL("./schema.sql", import.meta.url)),
    client: createClient(clientOptions(process.env.GITHUB_TOKEN, 1)),
    repositories,
    refreshBefore,
  });
});
