/**
 * Open Collectiveの寄付先の管理者を評価するコマンド。
 * node src/calc-contrib/admin-open-collective/main.ts --month 2026-11 [--target target.json]
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の引数」「出力」
 * @see ./evaluate.test.ts
 */
import { runCommand } from "../../infra/common/command.ts";
import { runEvaluation } from "../common/run.ts";
import { evaluateAdministrations } from "./evaluate.ts";

await runCommand(async () => {
  await runEvaluation(
    new URL("./results/", import.meta.url),
    { folder: "admin-open-collective", kinds: ["administration"], service: "open-collective" },
    evaluateAdministrations,
  );
});
