/**
 * Open Collectiveの寄付を、1か月ごとに集める。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「Open Collective」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import type { Client } from "../common/client.ts";
import { lastFinishedMonth, monthsBetween, type Period } from "../common/period.ts";
import { checkFailures, printSummary, runUnits, unreadNamed } from "../common/units.ts";
import { readDonations } from "./api.ts";
import { FIRST_MONTH } from "./source.ts";
import { saveDonations } from "./store.ts";

/**
 * 期間の寄付を集める。
 * 失敗した月があれば、一覧を書いたエラーを投げる。
 */
export async function crawlOpenCollective({
  db,
  client,
  period,
  now = () => new Date(),
}: {
  db: DatabaseSync;
  client: Client;
  period: Period;
  now?: () => Date;
}): Promise<void> {
  const { from, to } = period.all ? { from: FIRST_MONTH, to: lastFinishedMonth(now()) } : period;
  const failed = await runUnits(db, {
    label: "Open Collectiveの月",
    unread: unreadNamed(db, "month", monthsBetween(from, to)),
    concurrency: 1,
    now,
    fetch: ({ name }) => readDonations(client, name),
    save: (_unit, donations, fetchedAt) => {
      saveDonations(db, donations, fetchedAt);
      return "done";
    },
  });
  checkFailures(failed);
  printSummary(db, "Open Collective", { label: "寄付", table: "donations" });
}
