/**
 * GitHub Sponsorsの支援を評価するコマンド。
 * node src/calc-contrib/sponsor-github/main.ts --month 2026-11 [--target target.json]
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の引数」「出力」
 * @see ./evaluate.test.ts
 */
import { runCommand } from "../../infra/common/command.ts";
import { runEvaluation } from "../common/run.ts";
import { evaluateGithubSponsorships } from "./evaluate.ts";

await runCommand(async () => {
  await runEvaluation(
    new URL("./results/", import.meta.url),
    // serviceは、読むデータベースの名前。
    { folder: "sponsor-github", kinds: ["sponsorship"], service: "github-sponsors" },
    evaluateGithubSponsorships,
  );
});
