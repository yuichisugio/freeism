/**
 * GitHub Sponsorsの支援を取得するコマンド。
 * GITHUB_TOKEN=... node src/infra/github-sponsors/fetch.ts [--target target.json]
 * 読めるのは今の状態だけのため、期間の引数はない。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「GitHub Sponsors」
 * @see ./crawl.test.ts
 */
import { parseArgs } from "node:util";

import { createClient } from "../common/client.ts";
import { CommandError, runCommand } from "../common/command.ts";
import { databasePath, openDatabase } from "../common/database.ts";
import { parseRefresh, refreshOptions } from "../common/period.ts";
import { readTarget } from "../common/target.ts";
import { clientOptions } from "../github/api.ts";
import { crawlSponsors } from "./crawl.ts";

await runCommand(async () => {
  const { values } = parseArgs({
    options: { ...refreshOptions, target: { type: "string" } },
  });
  const refreshBefore = parseRefresh(values.refresh, new Date());
  const target = values.target === undefined ? undefined : await readTarget(values.target);
  if (target?.repositories.length === 0) {
    throw new CommandError(`対象のファイルのrepositoriesを書いてください: ${values.target}`);
  }

  await crawlSponsors({
    // 間隔は、同時に読む数で決まる。
    client: createClient(clientOptions(process.env.GITHUB_TOKEN, 10)),
    db: openDatabase(databasePath("github-sponsors"), new URL("./schema.sql", import.meta.url)),
    target,
    refreshBefore,
  });
});
