/**
 * Zennの記事を評価するコマンド。
 * node src/calc-contrib/article-zenn/main.ts --month 2026-11 [--target target.json]
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の引数」「出力」
 * @see ./evaluate.test.ts
 */
import { runCommand } from "../../infra/common/command.ts";
import { runArticleEvaluation } from "../common/article-evaluation.ts";
import { zennEvaluation } from "./evaluate.ts";

await runCommand(() =>
  runArticleEvaluation(zennEvaluation, new URL("./results/", import.meta.url)),
);
