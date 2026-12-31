/**
 * Zennの記事を評価するコマンド。
 * node src/calc-contrib/article-zenn/main.ts --month 2026-11 [--target target.json]
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の引数」「出力」
 * @see ./evaluate.test.ts
 */
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { runCommand } from "../../infra/common/command.ts";
import { databasePath } from "../../infra/common/database.ts";
import { parsePeriod, periodOptions } from "../../infra/common/period.ts";
import { readTarget } from "../../infra/common/target.ts";
import { writeResults } from "../common/output.ts";
import { accountPerson } from "../common/ranking.ts";
import { evaluateZenn } from "./evaluate.ts";

await runCommand(async () => {
  const { values } = parseArgs({
    options: {
      ...periodOptions,
      target: { type: "string" },
      "criterion-id": { type: "string" },
      "without-bookmarks": { type: "boolean" },
    },
  });
  const period = parsePeriod(values, new Date());
  const target = values.target === undefined ? null : await readTarget(values.target);

  const { contributions, lastMonth } = evaluateZenn({
    zennDatabase: databasePath("zenn"),
    bookmarkDatabase: values["without-bookmarks"] ? null : databasePath("hatena-bookmark"),
    period,
    target,
  });
  if (target && target.zennTopics.length === 0 && target.keywords.length === 0) {
    console.log("対象のファイルのzennTopicsとkeywordsが空のため、0件になります。");
  }

  await writeResults(fileURLToPath(new URL("./results/", import.meta.url)), contributions, {
    folder: "article-zenn",
    kinds: ["article"],
    personOf: accountPerson,
    criterionId: values["criterion-id"],
    period: period.all
      ? `全期間（〜${lastMonth}）`
      : period.from === lastMonth
        ? lastMonth
        : `${period.from}〜${lastMonth}`,
  });
});
