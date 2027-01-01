/**
 * GitHubでの19種類の活動を評価するコマンド。
 * node src/calc-contrib/code-github/main.ts --month 2026-11 --target target.json
 * node src/calc-contrib/code-github/main.ts --month 2026-11 --target target.json --kinds pull_request,review
 * node src/calc-contrib/code-github/main.ts --month 2026-11 --min-stars 10000
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の引数」「出力」
 * @see ./evaluate.test.ts
 */
import { runCommand } from "../../infra/common/command.ts";
import { runEvaluation } from "../common/run.ts";
import { evaluateCode } from "./evaluate.ts";
import { KINDS } from "./factors.ts";

await runCommand(async () => {
  await runEvaluation(
    new URL("./results/", import.meta.url),
    { folder: "code-github", kinds: KINDS, service: "github" },
    evaluateCode,
  );
});
