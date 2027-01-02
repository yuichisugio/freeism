/**
 * 論文の影響度を出すコマンド。
 * node src/calc-contrib/paper-openalex/main.ts --all [--partial]
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「論文の影響度」
 * @see ./evaluate.test.ts
 */
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { CommandError, runCommand } from "../../infra/common/command.ts";
import { databasePath } from "../../infra/common/database.ts";
import { openSnapshot } from "../../infra/openalex/source.ts";
import config from "./config.json" with { type: "json" };
import { evaluatePapers } from "./evaluate.ts";

await runCommand(async () => {
  const { values } = parseArgs({
    options: { all: { type: "boolean" }, partial: { type: "boolean" } },
  });
  if (!values.all) throw new CommandError("--allを指定してください。");
  const snapshot = openSnapshot(databasePath("openalex"), values.partial ?? false);

  // 実行日時は、手元の時刻のYYYY-MM-DD-HH:MM:SS.mmm。
  const now = new Date();
  const time = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString();
  const output = join(
    fileURLToPath(new URL("./results/", import.meta.url)),
    time.slice(0, 23).replace("T", "-"),
  );
  const { papers, authors } = await evaluatePapers(snapshot, config, output);
  console.log(
    `${snapshot.date}のスナップショット: 論文${papers}件、著者${authors}人\n出力: ${output}`,
  );
});
