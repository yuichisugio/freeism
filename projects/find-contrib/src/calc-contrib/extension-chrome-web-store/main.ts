/**
 * Chrome拡張機能と作者を評価するコマンド。
 * node src/calc-contrib/extension-chrome-web-store/main.ts --all [--target target.json]
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の引数」「出力」
 * @see ./evaluate.test.ts
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { runCommand } from "../../infra/common/command.ts";
import { databasePath } from "../../infra/common/database.ts";
import { parsePeriod, periodOptions } from "../../infra/common/period.ts";
import { readTarget } from "../../infra/common/target.ts";
import { writeResults } from "../common/output.ts";
import { accountPerson } from "../common/ranking.ts";
import { extensionsCsv } from "./csv.ts";
import { evaluateExtensions } from "./evaluate.ts";

await runCommand(async () => {
  const { values } = parseArgs({
    options: {
      ...periodOptions,
      target: { type: "string" },
      "criterion-id": { type: "string" },
    },
  });
  const { contributions, label } = evaluateExtensions({
    database: databasePath("chrome-web-store"),
    period: parsePeriod(values, new Date()),
    target: values.target === undefined ? null : await readTarget(values.target),
  });

  const results = fileURLToPath(new URL("./results/", import.meta.url));
  const output = await writeResults(results, contributions, {
    folder: "extension-chrome-web-store",
    kinds: ["extension"],
    personOf: accountPerson,
    criterionId: values["criterion-id"],
    period: label,
  });
  await writeFile(join(output, "extensions.csv"), extensionsCsv(contributions));
});
