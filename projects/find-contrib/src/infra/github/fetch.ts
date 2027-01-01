/**
 * GitHubのPR、Issue、Discussion、コミットと、ほかの活動を取得するコマンド。
 * GITHUB_TOKEN=... node src/infra/github/fetch.ts --month 2026-11 --target target.json
 * GITHUB_TOKEN=... node src/infra/github/fetch.ts --month 2026-11 --min-stars 10000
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
import { clientOptions } from "./api.ts";
import { crawlGithub } from "./crawl.ts";
import { parseScope } from "./source.ts";

await runCommand(async () => {
  const { values } = parseArgs({
    options: {
      ...periodOptions,
      ...refreshOptions,
      target: { type: "string" },
      "min-stars": { type: "string" },
    },
  });
  const period = parsePeriod(values, new Date());
  const refreshBefore = parseRefresh(values.refresh, new Date());
  const target = values.target === undefined ? null : await readTarget(values.target);
  if (target?.repositories.length === 0 && target.translations.length === 0) {
    throw new CommandError(
      `対象のファイルのrepositoriesかtranslationsを書いてください: ${values.target}`,
    );
  }

  await crawlGithub({
    scope: parseScope(target, values["min-stars"]),
    // 間隔は、同時に読む数で決まる。
    client: createClient(clientOptions(process.env.GITHUB_TOKEN, 10)),
    db: openDatabase(databasePath("github"), new URL("./schema.sql", import.meta.url)),
    period,
    refreshBefore,
  });
});
