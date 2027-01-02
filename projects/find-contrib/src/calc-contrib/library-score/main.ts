/**
 * ライブラリに点を付けるコマンド。
 * node src/calc-contrib/library-score/main.ts --month 2026-11 --target target.json
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「ライブラリの点」
 * @see ./evaluate.test.ts
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { CommandError, runCommand } from "../../infra/common/command.ts";
import { databasePath } from "../../infra/common/database.ts";
import { parsePeriod } from "../../infra/common/period.ts";
import { readTarget } from "../../infra/common/target.ts";
import { readRepositories } from "../../infra/github-dependencies/source.ts";
import { evaluateLibrary } from "./evaluate.ts";

await runCommand(async () => {
  const { values } = parseArgs({
    options: { month: { type: "string" }, target: { type: "string" } },
  });
  if (values.month === undefined || values.target === undefined) {
    throw new CommandError("--monthと--targetを指定してください。");
  }
  parsePeriod({ month: values.month }, new Date());
  const target = await readTarget(values.target);
  if (target.packages.length === 0 && target.repositories.length === 0) {
    console.log("対象のファイルのpackagesとrepositoriesが空のため、0点になります。");
  }

  const result = evaluateLibrary({
    database: databasePath("package-registry"),
    month: values.month,
    target,
    repositories:
      target.repositories.length > 0
        ? readRepositories(databasePath("github-dependencies"), target, values.month)
        : [],
  });

  // 実行日時は、手元の時刻のYYYY-MM-DD-HH:MM:SS.mmm。
  const now = new Date();
  const time = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString();
  const output = join(
    fileURLToPath(new URL("./results/", import.meta.url)),
    time.slice(0, 23).replace("T", "-"),
  );
  await mkdir(output, { recursive: true });
  await writeFile(join(output, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
  console.log(`${result.name}: ${result.points.toFixed(1)}点\n出力: ${output}`);
});
