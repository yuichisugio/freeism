/**
 * サービスの順位の元データを取得して、データベースに入れるコマンド。
 * node src/infra/service-ranking/fetch.ts --month 2026-11
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「サービスの順位」
 * @see ./fetch.test.ts
 */
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { createClient } from "../common/client.ts";
import { CommandError, runCommand } from "../common/command.ts";
import { databasePath, openDatabase } from "../common/database.ts";
import { parsePeriod } from "../common/period.ts";
import { downloadSources, radarOptions } from "./download.ts";
import { importRanking } from "./import-files.ts";

await runCommand(async () => {
  const { values } = parseArgs({ options: { month: { type: "string" } } });
  const { month } = values;
  if (month === undefined) throw new CommandError("--monthを指定してください。");
  parsePeriod({ month }, new Date());
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!token) throw new CommandError("環境変数のCLOUDFLARE_API_TOKENが必要です。");

  const source = fileURLToPath(new URL(`./results/source/${month}/`, import.meta.url));
  await downloadSources({
    radar: createClient(radarOptions(token)),
    files: createClient({ requestsPerSecond: 2 }),
    month,
    output: source,
  });
  const count = await importRanking({
    db: openDatabase(databasePath("service-ranking"), new URL("./schema.sql", import.meta.url)),
    input: source,
    month,
  });
  console.log(`${month}の${count}件のドメインを取得しました。\n元データ: ${source}`);
});
