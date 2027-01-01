/**
 * 取得済みの取引のCSVから、opensourceが預かる寄付を、そろっている月だけ取り込む。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「取得済みのデータの取り込み」
 * @see ./import-csv.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import type { Client } from "../common/client.ts";
import { readCsv } from "../common/csv.ts";
import { transaction, upsert } from "../common/database.ts";
import { MISSING_TOLERANCE, type Row, saveRows } from "../common/import.ts";
import { formatMonths, lastFinishedMonth, monthsBetween } from "../common/period.ts";
import { addUnits, finishedMonths, PROGRESS_INTERVAL_MS } from "../common/units.ts";
import { type Donation, HOST, readMonth } from "./api.ts";
import { donationKind, FIRST_MONTH } from "./source.ts";
import { saveDonations } from "./store.ts";

/** アカウントのCSVのうち、使う項目。 */
type Account = { id: string; githubUrl: string | null };

const isDonation = (row: Row) =>
  row.kind === "CONTRIBUTION" &&
  row.type === "CREDIT" &&
  row.host_slug === HOST &&
  row.isRefund === "false";

/** 取引の行を、APIの応答と同じ形にする。 */
function toDonation(row: Row, accountOf: Map<string, Account>): Donation {
  const [donor, recipient] = [row.opposite_slug!, row.account_slug!];
  const account = accountOf.get(donor);
  return {
    group: row.group!,
    createdAt: row.createdAt!,
    isRefunded: row.isRefunded === "true",
    amountInHostCurrency: {
      valueInCents: Math.round(Number(row.amount) * 100),
      currency: row.currency!,
    },
    host: { slug: HOST },
    fromAccount: {
      id: account?.id ?? donor,
      slug: donor,
      // 匿名の人と、登録せずに寄付した人は、アカウントのCSVにない。
      isIncognito: !account && donor.startsWith("incognito-"),
      isGuest: !account && donor.startsWith("guest-"),
      socialLinks: account?.githubUrl ? [{ type: "GITHUB", url: account.githubUrl }] : [],
    },
    toAccount: {
      id: accountOf.get(recipient)?.id ?? recipient,
      slug: recipient,
      repositoryUrl: accountOf.get(recipient)?.githubUrl ?? null,
    },
  };
}

/**
 * CSVの寄付を保存し、件数のそろっている月を、終わったものとして記録する。
 * 飛ばした月と、その理由を表示する。
 */
export async function importDonations({
  db,
  client,
  transactions,
  accounts,
  fetchedAt,
}: {
  db: DatabaseSync;
  client: Client;
  /** 取引のCSVのパス。 */
  transactions: string;
  /** アカウントのCSVのパス。 */
  accounts: string;
  /** CSVの中身の取得を始めた日時。 */
  fetchedAt: Date;
}): Promise<void> {
  const time = fetchedAt.toISOString();
  const kind = donationKind();
  const alreadyFinished = new Set(finishedMonths(db, kind));
  const months = monthsBetween(FIRST_MONTH, lastFinishedMonth(fetchedAt));
  const candidates = new Set(months.filter((month) => !alreadyFinished.has(month)));

  // 1. アカウントのIDとGitHubのURLを読む。
  const accountOf = new Map<string, Account>();
  for await (const { id, slug, links } of readCsv(accounts)) {
    const githubUrl = links!
      .split(" ")
      .find((url) => /^https?:\/\/(www\.)?github\.com\//i.test(url));
    accountOf.set(slug!, { id: id!, githubUrl: githubUrl ?? null });
  }

  // 2. 寄付を保存する。
  // ドル以外の寄付は、レートが分かるまで残しておく。
  const countOf = new Map<string, number>();
  const foreign = new Map<string, Donation[]>();
  const findNewer = db.prepare("SELECT 1 FROM donations WHERE id = ? AND fetched_at > ?");
  await saveRows(db, transactions, (row) => {
    const month = row.createdAt!.slice(0, 7);
    if (!isDonation(row) || !candidates.has(month)) return;
    countOf.set(month, (countOf.get(month) ?? 0) + 1);
    // 寄付先を指定して、CSVより後に読んだ寄付は、そのままにする。
    if (findNewer.get(row.group!, time)) return;
    const donation = toDonation(row, accountOf);
    if (donation.amountInHostCurrency.currency === "USD") saveDonations(db, [donation], time);
    else foreign.set(month, [...(foreign.get(month) ?? []), donation]);
  });

  // 3. 月ごとに、件数がそろっているかを確かめて記録する。
  console.log(`${candidates.size}か月の件数を、APIで確かめます。`);
  // 途中で止まったときに、確かめていない月を、終わったとみなさないようにする。
  addUnits(db, kind, candidates);
  const lacking: string[] = [];
  let checkedCount = 0;
  const progress = setInterval(() => {
    console.log(`Open Collectiveの月: ${checkedCount}件確かめました`);
  }, PROGRESS_INTERVAL_MS);
  try {
    for (const month of candidates) {
      const donations = foreign.get(month) ?? [];
      const { count, inDollars } = await readMonth(client, month, donations);
      const isComplete = count - (countOf.get(month) ?? 0) <= count * MISSING_TOLERANCE;
      transaction(db, () => {
        saveDonations(db, inDollars, time);
        if (isComplete)
          upsert(db, "units", { kind, name: month, status: "done", fetched_at: time });
      });
      if (!isComplete) lacking.push(month);
      checkedCount++;
    }
  } finally {
    clearInterval(progress);
  }

  // --------------------------------------------------
  // 結果の表示
  // --------------------------------------------------

  const total = [...countOf.values()].reduce((sum, count) => sum + count, 0);
  console.log(`${total}件の寄付を取り込みました。`);
  const skipped: [string, string[]][] = [
    ["すでに終わっている", months.filter((month) => alreadyFinished.has(month))],
    ["CSVの寄付が足りない", lacking],
  ];
  for (const [reason, names] of skipped) {
    if (names.length > 0) console.log(`${reason}ため、飛ばした月: ${formatMonths(names)}`);
  }
}
