/**
 * open-collective.dbを読んで、寄付の点を付ける。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「計算式」「出力」
 * @see ./evaluate.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { readDatabase } from "../../infra/common/database.ts";
import {
  type Period,
  periodLabel,
  resolveRange,
  type TimeRange,
} from "../../infra/common/period.ts";
import type { Target } from "../../infra/common/target.ts";
import {
  donationCoverage,
  fetchCommand,
  ORIGIN,
  recipientScope,
} from "../../infra/open-collective/source.ts";
import type { Contribution } from "../common/contribution.ts";
import { degree } from "../common/score.ts";
import config from "./config.json" with { type: "json" };

/**
 * 期間の寄付を、月、寄付した人、寄付先ごとに合計して読む。
 * 匿名のもの、登録していない人のもの、返金されたものは除く。
 */
function* readSponsorships(
  db: DatabaseSync,
  range: TimeRange,
  target: Target | null,
): Generator<Contribution> {
  const { max, half } = config.sponsorship;
  const rows = db
    .prepare(
      `SELECT substr(d.created_at, 1, 7) AS month, SUM(d.amount_cents) AS cents,
         donors.id AS donor_id, donors.slug AS donor, donors.github_username,
         recipients.slug AS recipient
       FROM donations d
         JOIN donors ON donors.id = d.donor_id
         JOIN recipients ON recipients.id = d.recipient_id
       WHERE d.created_at >= :since AND d.created_at < :until AND d.refunded = 0
         AND donors.incognito = 0 AND donors.guest = 0
         AND (:ids IS NULL OR recipients.id IN (SELECT value FROM json_each(:ids)))
         AND (:host IS NULL OR d.host = :host)
       GROUP BY month, donors.id, recipients.id
       ORDER BY month, donor, recipient`,
    )
    .iterate({ ...range, ...recipientScope(db, target) });

  for (const row of rows) {
    const dollars = (row.cents as number) / 100;
    const sponsorshipDegree = degree(dollars, half);
    yield {
      kind: "sponsorship",
      service: "open-collective",
      target: target?.name ?? null,
      user: row.donor as string,
      userId: row.donor_id as string,
      userUrl: `${ORIGIN}/${row.donor}`,
      github: row.github_username as string | null,
      url: `${ORIGIN}/${row.recipient}`,
      date: `${row.month}-01T00:00:00Z`,
      count: dollars,
      max,
      degree: sponsorshipDegree,
      points: max * sponsorshipDegree,
    };
  }
}

/**
 * 期間の寄付の貢献と、表示する期間を返す。
 * データが足りなければ、足りないものと取得のコマンドを表示するエラーを投げる。
 */
export function evaluateSponsorships({
  database,
  period,
  target,
}: {
  database: string;
  period: Period;
  target: Target | null;
}): { contributions: Contribution[]; label: string } {
  if (target?.openCollective.length === 0 && target.repositories.length === 0) {
    console.log("対象のファイルのopenCollectiveとrepositoriesが空のため、0件になります。");
    return { contributions: [], label: periodLabel(period) };
  }

  const command = fetchCommand(period, target);
  const db = readDatabase(database, command);
  try {
    const { range, label } = resolveRange(period, donationCoverage(db, target), command);
    return { contributions: [...readSponsorships(db, range, target)], label };
  } finally {
    db.close();
  }
}
