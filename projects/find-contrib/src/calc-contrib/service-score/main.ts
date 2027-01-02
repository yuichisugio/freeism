/**
 * 世界のサービスの利用者数と点を出すコマンド。
 * node src/calc-contrib/service-score/main.ts --month 2026-11
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「サービスの点」
 * @see ./evaluate.test.ts
 */
import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { CommandError, runCommand } from "../../infra/common/command.ts";
import { databasePath } from "../../infra/common/database.ts";
import { parsePeriod } from "../../infra/common/period.ts";
import { servicesCsv } from "./csv.ts";
import { evaluateServices } from "./evaluate.ts";
import { readLists } from "./lists.ts";

await runCommand(async () => {
  const { values } = parseArgs({ options: { month: { type: "string" } } });
  if (values.month === undefined) throw new CommandError("--monthを指定してください。");
  parsePeriod({ month: values.month }, new Date());

  const services = evaluateServices({
    database: databasePath("service-ranking"),
    month: values.month,
    lists: await readLists(),
  });

  // 実行日時は、手元の時刻のYYYY-MM-DD-HH:MM:SS.mmm。
  const now = new Date();
  const time = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString();
  const output = join(
    fileURLToPath(new URL("./results/", import.meta.url)),
    time.slice(0, 23).replace("T", "-"),
  );
  await mkdir(output, { recursive: true });
  await pipeline(
    Readable.from(servicesCsv(services)),
    createWriteStream(join(output, "services.csv")),
  );
  const scoredCount = services.filter(({ points }) => points > 0).length;
  console.log(
    `サービス: ${services.length}件、点の付いたサービス: ${scoredCount}件\n出力: ${output}`,
  );
});
