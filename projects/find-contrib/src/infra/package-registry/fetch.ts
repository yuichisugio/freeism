/**
 * パッケージのダウンロード数を取得するコマンド。
 * node src/infra/package-registry/fetch.ts --month 2026-11 --target target.json [--refresh 2027-01-05]
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「ダウンロード数」
 */
import { parseArgs } from "node:util";

import { createClient } from "../common/client.ts";
import { CommandError, runCommand } from "../common/command.ts";
import { databasePath, openDatabase } from "../common/database.ts";
import { parsePeriod, parseRefresh, refreshOptions } from "../common/period.ts";
import { readTarget } from "../common/target.ts";
import { crawlDownloads } from "./crawl.ts";

await runCommand(async () => {
  const { values } = parseArgs({
    options: { month: { type: "string" }, target: { type: "string" }, ...refreshOptions },
  });
  if (values.month === undefined || values.target === undefined) {
    throw new CommandError("--monthと--targetを指定してください。");
  }
  parsePeriod({ month: values.month }, new Date());
  const { packages } = await readTarget(values.target);
  if (packages.length === 0) {
    console.log("対象のファイルのpackagesが空のため、読むものがありません。");
    return;
  }

  await crawlDownloads({
    db: openDatabase(databasePath("package-registry"), new URL("./schema.sql", import.meta.url)),
    createClient: () => createClient({ requestsPerSecond: 1 }),
    month: values.month,
    packages,
    refreshBefore: parseRefresh(values.refresh, new Date()),
  });
  console.log("ダウンロード数の取得が終わりました。");
});
