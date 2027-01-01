/**
 * github-sponsors.dbを読んで、支援の点を付ける。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「数えるものと満点」「出力」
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
import { coverage, fetchCommand, maintainerIds } from "../../infra/github-sponsors/source.ts";
import type { Contribution } from "../common/contribution.ts";
import { githubContribution, ORIGIN } from "../common/github.ts";
import config from "./config.json" with { type: "json" };

/**
 * 期間の支援を、支援した人、支援先、月ごとに1件読む。
 * 人と団体を数え、自分自身への支援は除く。
 */
function* readSponsorships(
  db: DatabaseSync,
  { since, until }: TimeRange,
  target: Target | null,
): Generator<Contribution> {
  const rows = db
    .prepare(
      `SELECT s.month, sponsor.id AS user_id, sponsor.login, sponsored.login AS sponsored
       FROM sponsorships s
         JOIN accounts sponsor ON sponsor.id = s.sponsor_id
         JOIN accounts sponsored ON sponsored.id = s.sponsored_id
       WHERE s.month >= :since AND s.month < :until
         AND s.sponsor_id != s.sponsored_id AND sponsor.type IN ('User', 'Organization')
         AND (:ids IS NULL OR s.sponsored_id IN (SELECT value FROM json_each(:ids)))
       ORDER BY s.month, sponsor.login, sponsored.login`,
    )
    .iterate({
      since: since.slice(0, 7),
      until: until.slice(0, 7),
      ids: target && JSON.stringify(maintainerIds(db, target)),
    });

  for (const row of rows) {
    yield githubContribution({
      kind: "sponsorship",
      target: target?.name ?? null,
      user: row.login as string,
      userId: row.user_id as number,
      url: `${ORIGIN}/sponsors/${row.sponsored}`,
      date: `${row.month}-01T00:00:00Z`,
      max: config.sponsorship.max,
    });
  }
}

/**
 * 期間の支援の貢献と、表示する期間を返す。
 * データが足りなければ、足りないものと取得のコマンドを表示するエラーを投げる。
 */
export function evaluateGithubSponsorships({
  database,
  period,
  target,
}: {
  database: string;
  period: Period;
  target: Target | null;
}): { contributions: Contribution[]; label: string } {
  if (target?.repositories.length === 0) {
    console.log("対象のファイルのrepositoriesが空のため、0件になります。");
    return { contributions: [], label: periodLabel(period) };
  }

  const command = fetchCommand(target);
  const db = readDatabase(database, command);
  try {
    const { range, label } = resolveRange(period, coverage(db, target), command);
    return { contributions: [...readSponsorships(db, range, target)], label };
  } finally {
    db.close();
  }
}
