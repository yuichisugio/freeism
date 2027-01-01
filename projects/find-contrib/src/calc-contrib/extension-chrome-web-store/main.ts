/**
 * Chrome拡張機能と作者を評価するコマンド。
 * node src/calc-contrib/extension-chrome-web-store/main.ts --all [--target target.json]
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の引数」「出力」
 * @see ./evaluate.test.ts
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { runCommand } from "../../infra/common/command.ts";
import { runEvaluation } from "../common/run.ts";
import { extensionsCsv } from "./csv.ts";
import { evaluateExtensions } from "./evaluate.ts";

await runCommand(async () => {
  const { contributions, output } = await runEvaluation(
    new URL("./results/", import.meta.url),
    { folder: "extension-chrome-web-store", kinds: ["extension"], service: "chrome-web-store" },
    evaluateExtensions,
  );
  await writeFile(join(output, "extensions.csv"), extensionsCsv(contributions));
});
