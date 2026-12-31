/**
 * 応答から残す項目を選んで保存する。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の決まり」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { upsert } from "../common/database.ts";
import { toUtc } from "../common/period.ts";
import type { Donation } from "./api.ts";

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
 * 寄付と、寄付した人と寄付先を保存する。
 * トランザクションの中で呼ぶ。
 */
export function saveDonations(db: DatabaseSync, donations: Donation[], fetchedAt: string): void {
  for (const donation of donations) {
    const { fromAccount: donor, toAccount: recipient } = donation;
    upsert(db, "donations", {
      id: donation.id,
      created_at: toUtc(donation.createdAt),
      amount_cents: donation.amountInHostCurrency.valueInCents,
      refunded: Number(donation.isRefunded),
      donor_id: donor.id,
      recipient_id: recipient.id,
      fetched_at: fetchedAt,
    });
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
