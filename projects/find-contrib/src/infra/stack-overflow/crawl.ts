/**
 * Stack Overflowの質問と回答を、1日ごとか、タグと年ごとに集める。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「Stack Overflow」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import type { Client } from "../common/client.ts";
import { daysInMonths } from "../common/period.ts";
import type { FetchScope } from "../common/target.ts";
import { checkFailures, monthRound, printSummary, runUnits, unreadNamed } from "../common/units.ts";
import { createStackOverflowApi } from "./api.ts";
import { tagUnits } from "./source.ts";
import { saveQuestions } from "./store.ts";

/**
 * 範囲の質問と回答を集める。
 * 失敗した単位があれば、一覧を書いたエラーを投げる。
 */
export async function crawlStackOverflow({
  db,
  client,
  scope,
  key,
  refreshBefore = "",
  now = () => new Date(),
}: {
  db: DatabaseSync;
  client: Client;
  scope: FetchScope;
  key: string | undefined;
  /** この日時より前に読んだものを読み直す。 */
  refreshBefore?: string;
  now?: () => Date;
}): Promise<void> {
  const api = createStackOverflowApi(client, key);
  const failed = await runUnits(db, {
    label: scope.tags ? "Stack Overflowのタグと年" : "Stack Overflowの日",
    unread: scope.tags
      ? unreadNamed(
          db,
          "tag",
          tagUnits(scope.tags, now().getUTCFullYear()),
          monthRound(now(), refreshBefore),
        )
      : unreadNamed(db, "day", daysInMonths(scope.from, scope.to), { startedAt: refreshBefore }),
    concurrency: 1,
    now,
    fetch: ({ kind, name }) => {
      if (kind === "day") return api.day(name);
      const [tag, year] = name.split("/") as [string, string];
      return api.tagged(tag, Number(year));
    },
    save: (_unit, questions, fetchedAt) => {
      saveQuestions(db, questions, fetchedAt);
      return "done";
    },
  });
  checkFailures(failed);
  printSummary(db, "Stack Overflow", { label: "回答", table: "answers" });
}
