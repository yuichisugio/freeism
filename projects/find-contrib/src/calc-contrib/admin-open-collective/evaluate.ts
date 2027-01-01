/**
 * open-collective.dbを読んで、寄付先の管理者に点を付ける。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「計算式」「出力」
 * @see ./evaluate.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { readDatabase } from "../../infra/common/database.ts";
import {
  lastFinishedMonth,
  monthsBetween,
  type Period,
  periodLabel,
  resolveRange,
  type TimeRange,
} from "../../infra/common/period.ts";
import type { Target } from "../../infra/common/target.ts";
import {
  adminCoverage,
  fetchCommand,
  ORIGIN,
  recipientScope,
} from "../../infra/open-collective/source.ts";
import type { Contribution } from "../common/contribution.ts";
import config from "./config.json" with { type: "json" };

/**
 * 期間の管理者を、月、人、寄付先ごとに1件にして読む。
 * 始めた月から、最後に確かめた月までを数える。
 */
function* readAdministrations(
  db: DatabaseSync,
  { since, until }: TimeRange,
  target: Target | null,
): Generator<Contribution> {
  const { max } = config.administration;
  const firstMonth = since.slice(0, 7);
  const lastMonth = lastFinishedMonth(new Date(until));
  const rows = db
    .prepare(
      `SELECT admins.member_id, admins.slug AS member, admins.github_username,
         recipients.slug AS recipient,
         max(substr(admins.since, 1, 7), :firstMonth) AS first,
         min(substr(admins.fetched_at, 1, 7), :lastMonth) AS last
       FROM admins JOIN recipients ON recipients.id = admins.recipient_id
       WHERE (:ids IS NULL OR recipients.id IN (SELECT value FROM json_each(:ids)))
         AND (:host IS NULL OR admins.host = :host)
       ORDER BY member, recipient`,
    )
    .iterate({ firstMonth, lastMonth, ...recipientScope(db, target) });

  for (const row of rows) {
    for (const month of monthsBetween(row.first as string, row.last as string)) {
      yield {
        kind: "administration",
        service: "open-collective",
        target: target?.name ?? null,
        user: row.member as string,
        userId: row.member_id as string,
        userUrl: `${ORIGIN}/${row.member}`,
        github: row.github_username as string | null,
        url: `${ORIGIN}/${row.recipient}`,
        date: `${month}-01T00:00:00Z`,
        count: null,
        max,
        degree: 1,
        points: max,
      };
    }
  }
}

/**
 * 期間の管理者の貢献と、表示する期間を返す。
 * データが足りなければ、足りないものと取得のコマンドを表示するエラーを投げる。
 */
export function evaluateAdministrations({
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
    const { range, label } = resolveRange(period, adminCoverage(db, target), command);
    return { contributions: [...readAdministrations(db, range, target)], label };
  } finally {
    db.close();
  }
}
