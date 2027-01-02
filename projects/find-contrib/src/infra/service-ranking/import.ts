/**
 * Cloudflare RadarとCrUXのファイルから、サービスの順位を取り込むコマンド。
 * node src/infra/service-ranking/import.ts --month 2026-11 --input {元データのフォルダ}
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「サービスの順位」
 * @see ./import.test.ts
 */
import { parseArgs } from "node:util";

import { CommandError, runCommand } from "../common/command.ts";
import { databasePath, openDatabase } from "../common/database.ts";
import { parsePeriod } from "../common/period.ts";
import { importRanking } from "./import-files.ts";

await runCommand(async () => {
  const { values } = parseArgs({
    options: { month: { type: "string" }, input: { type: "string" } },
  });
  if (values.month === undefined || values.input === undefined) {
    throw new CommandError("--monthと--inputを指定してください。");
  }
  parsePeriod({ month: values.month }, new Date());

  const count = await importRanking({
    db: openDatabase(databasePath("service-ranking"), new URL("./schema.sql", import.meta.url)),
    input: values.input,
    month: values.month,
  });
  console.log(`${values.month}の${count}件のドメインを取り込みました。`);
});
