/**
 * Open Collectiveの寄付を1か月ごとに、管理者を寄付先ごとに集める。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「Open Collective」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import type { Client } from "../common/client.ts";
import { lastFinishedMonth, monthsBetween, type Period } from "../common/period.ts";
import type { Target } from "../common/target.ts";
import { checkFailures, monthRound, printSummary, runUnits, unreadNamed } from "../common/units.ts";
import { readDonations, readRecipient, readRecipients } from "./api.ts";
import { adminUnits, donationKind, FIRST_MONTH, recipientNames } from "./source.ts";
import { saveDonations, saveRecipient } from "./store.ts";

/**
 * 期間の寄付と、今の管理者を集める。
 * 対象に寄付先の名前があれば、その寄付先だけを読む。
 * 失敗した単位があれば、一覧を書いたエラーを投げる。
 */
export async function crawlOpenCollective({
  db,
  client,
  period,
  target,
  refreshBefore = "",
  now = () => new Date(),
}: {
  db: DatabaseSync;
  client: Client;
  period: Period;
  target?: Target;
  /** この日時より前に読んだものを読み直す。 */
  refreshBefore?: string;
  now?: () => Date;
}): Promise<void> {
  const names = recipientNames(target);

  // 1. 管理者を読む。
  // ない名前に気づけるように、寄付より先に読む。
  const admins = adminUnits(names);
  const failed = await runUnits(db, {
    label: "Open Collectiveの管理者",
    unread: unreadNamed(db, admins.kind, admins.names, monthRound(now(), refreshBefore)),
    concurrency: 1,
    now,
    fetch: async ({ name }) =>
      names.length > 0 ? [await readRecipient(client, name)] : readRecipients(client),
    save: (_unit, recipients, fetchedAt) => {
      for (const recipient of recipients) saveRecipient(db, recipient, fetchedAt);
      return "done";
    },
  });

  // 2. 寄付を読む。
  const { from, to } = period.all ? { from: FIRST_MONTH, to: lastFinishedMonth(now()) } : period;
  for (const slug of names.length > 0 ? names : [undefined]) {
    const failedMonths = await runUnits(db, {
      label: `Open Collectiveの月${slug ? `（${slug}）` : ""}`,
      unread: unreadNamed(db, donationKind(slug), monthsBetween(from, to), {
        startedAt: refreshBefore,
      }),
      concurrency: 1,
      now,
      fetch: ({ name }) => readDonations(client, name, slug),
      save: (_unit, donations, fetchedAt) => {
        saveDonations(db, donations, fetchedAt);
        return "done";
      },
    });
    failed.push(...failedMonths);
  }
  checkFailures(failed);
  printSummary(db, "Open Collective", { label: "寄付", table: "donations" });
}
