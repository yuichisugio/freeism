/**
 * 応答から残す項目を選んで保存する。
 * どの関数も、トランザクションの中で呼ぶ。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「GitHub Sponsors」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { upsert } from "../common/database.ts";
import { monthsBetween } from "../common/period.ts";
import type { Account, Sponsorship } from "./api.ts";

/** アカウントを保存する。 */
export function saveAccount(db: DatabaseSync, { databaseId, login, __typename }: Account): void {
  upsert(db, "accounts", { id: databaseId, login, type: __typename });
}

/**
 * 支援した月を足す。
 * 続いている支援は、始めた月から、確かめた月までを入れる。
 * 1回だけの支援と終わった支援は、いつまで続いたかが分からないため、始めた月と、金額を選んだ月だけを入れる。
 * 前に入れた月は消さない。
 */
export function saveSponsorships(
  db: DatabaseSync,
  sponsoredId: number,
  sponsorships: Sponsorship[],
  fetchedAt: string,
): void {
  const insert = db.prepare(
    "INSERT OR IGNORE INTO sponsorships (sponsored_id, sponsor_id, month) VALUES (?, ?, ?)",
  );
  for (const sponsorship of sponsorships) {
    const { createdAt, isActive, isOneTimePayment, tierSelectedAt, sponsorEntity } = sponsorship;
    if (!sponsorEntity) continue;
    saveAccount(db, sponsorEntity);
    const start = createdAt.slice(0, 7);
    const months =
      isActive && !isOneTimePayment
        ? monthsBetween(start, fetchedAt.slice(0, 7))
        : [start, (tierSelectedAt ?? createdAt).slice(0, 7)];
    for (const month of months) insert.run(sponsoredId, sponsorEntity.databaseId, month);
  }
}

/** リポジトリの支援先を、今のものに置き換える。 */
export function saveMaintainers(db: DatabaseSync, repository: string, accounts: Account[]): void {
  db.prepare("DELETE FROM repository_maintainers WHERE repository = ?").run(repository);
  for (const account of accounts) {
    saveAccount(db, account);
    upsert(db, "repository_maintainers", { repository, sponsored_id: account.databaseId });
  }
}
