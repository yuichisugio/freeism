/**
 * dev.toの記事を、1日ごとか、タグごとに集める。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「dev.to」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import type { Client } from "../common/client.ts";
import { daysInMonths } from "../common/period.ts";
import type { FetchScope } from "../common/target.ts";
import { checkFailures, monthRound, printSummary, runUnits, unreadNamed } from "../common/units.ts";
import { createDevToApi } from "./api.ts";
import { saveArticles } from "./store.ts";

/**
 * 範囲の記事を集める。
 * 月のすべての記事は、位置を探し直さずに済むように、新しい日から順に読む。
 * 失敗した単位があれば、一覧を書いたエラーを投げる。
 */
export async function crawlDevTo({
  db,
  client,
  scope,
  refreshBefore = "",
  now = () => new Date(),
}: {
  db: DatabaseSync;
  client: Client;
  scope: FetchScope;
  /** この日時より前に読んだものを読み直す。 */
  refreshBefore?: string;
  now?: () => Date;
}): Promise<void> {
  const api = createDevToApi(client);
  const failed = await runUnits(db, {
    label: scope.tags ? "dev.toのタグ" : "dev.toの日",
    unread: scope.tags
      ? unreadNamed(db, "tag", scope.tags, monthRound(now(), refreshBefore))
      : unreadNamed(db, "day", daysInMonths(scope.from, scope.to).toReversed(), {
          startedAt: refreshBefore,
        }),
    concurrency: 1,
    now,
    fetch: ({ kind, name }) => (kind === "tag" ? api.tagged(name) : api.day(name)),
    save: (_unit, articles, fetchedAt) => {
      saveArticles(db, articles, fetchedAt);
      return "done";
    },
  });
  checkFailures(failed);
  printSummary(db, "dev.to");
}
