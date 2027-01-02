/**
 * 応答から残す項目を選んで保存する。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の決まり」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { upsert } from "../common/database.ts";
import { toUtc } from "../common/period.ts";
import type { Donation, Recipient } from "./api.ts";

/** GitHubの、人か団体のURL。 */
const GITHUB_PROFILE = /^https?:\/\/(?:www\.)?github\.com\/([a-z\d-]+)\/?(?:[?#].*)?$/i;

/**
 * 本人が登録したリンクから、GitHub名を取り出す。
 * リポジトリなどのURLは、本人のものとは限らないため使わない。
 */
function githubUsername(links: Donation["fromAccount"]["socialLinks"]): string | null {
  const link = links.find(({ type }) => type === "GITHUB");
  return GITHUB_PROFILE.exec(link?.url ?? "")?.[1] ?? null;
}

/**
 * 取り込みで名前をIDの代わりにした人の寄付を、本来のIDに付け替える。
 *
 * @see ./import-csv.ts
 */
function replaceTemporaryId(db: DatabaseSync, { id, slug }: Donation["fromAccount"]): void {
  if (id === slug) return;
  const { changes } = db.prepare("DELETE FROM donors WHERE id = ?").run(slug);
  if (changes === 0) return;
  db.prepare("UPDATE donations SET donor_id = ? WHERE donor_id = ?").run(id, slug);
}

/**
 * 寄付と、寄付した人と寄付先を保存する。
 * トランザクションの中で呼ぶ。
 */
export function saveDonations(db: DatabaseSync, donations: Donation[], fetchedAt: string): void {
  for (const donation of donations) {
    const { fromAccount: donor, toAccount: recipient } = donation;
    upsert(db, "donations", {
      id: donation.group,
      created_at: toUtc(donation.createdAt),
      amount_cents: donation.amountInHostCurrency.valueInCents,
      refunded: Number(donation.isRefunded),
      donor_id: donor.id,
      recipient_id: recipient.id,
      host: donation.host?.slug ?? null,
      fetched_at: fetchedAt,
    });
    replaceTemporaryId(db, donor);
    upsert(db, "donors", {
      id: donor.id,
      slug: donor.slug,
      incognito: Number(donor.isIncognito),
      guest: Number(donor.isGuest ?? false),
      github_username: githubUsername(donor.socialLinks),
    });
    upsert(db, "recipients", {
      id: recipient.id,
      slug: recipient.slug,
      repository_url: recipient.repositoryUrl,
    });
  }
}

/**
 * 寄付先と、その管理者を保存する。
 * 読み直していなくなった人は、最後に確かめた日時を変えずに残す。
 * トランザクションの中で呼ぶ。
 */
export function saveRecipient(db: DatabaseSync, recipient: Recipient, fetchedAt: string): void {
  upsert(db, "recipients", {
    id: recipient.id,
    slug: recipient.slug,
    repository_url: recipient.repositoryUrl,
  });
  // 一度やめて戻った人は、始めの日を残す。
  const save = db.prepare(`
    INSERT INTO admins (recipient_id, member_id, slug, github_username, host, since, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT DO UPDATE SET
      slug = excluded.slug, github_username = excluded.github_username, host = excluded.host,
      since = min(since, excluded.since), fetched_at = excluded.fetched_at
  `);
  for (const { since, account } of recipient.members.nodes) {
    save.run(
      recipient.id,
      account.id,
      account.slug,
      githubUsername(account.socialLinks),
      recipient.host?.slug ?? null,
      toUtc(since),
      fetchedAt,
    );
  }
}
