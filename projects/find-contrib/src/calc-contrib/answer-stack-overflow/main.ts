/**
 * Stack Overflowの回答を評価するコマンド。
 * node src/calc-contrib/answer-stack-overflow/main.ts --month 2026-11 [--target target.json]
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の引数」「出力」
 * @see ./evaluate.test.ts
 */
import { runCommand } from "../../infra/common/command.ts";
import { runEvaluation } from "../common/run.ts";
import { evaluateAnswers } from "./evaluate.ts";

await runCommand(async () => {
  await runEvaluation(
    new URL("./results/", import.meta.url),
    { folder: "answer-stack-overflow", kinds: ["answer"], service: "stack-overflow" },
    evaluateAnswers,
  );
});
