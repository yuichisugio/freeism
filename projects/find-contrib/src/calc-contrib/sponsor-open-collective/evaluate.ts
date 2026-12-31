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
import { coverage, fetchCommand } from "../../infra/open-collective/source.ts";
import type { Contribution } from "../common/contribution.ts";
import { degree } from "../common/score.ts";
import config from "./config.json" with { type: "json" };

const ORIGIN = "https://opencollective.com";

// --------------------------------------------------
// 対象の寄付先
// --------------------------------------------------

/**
 * GitHubのURLから、{owner}か{owner}/{repo}を小文字で取り出す。
 * リポジトリの下のページのURLも、そのリポジトリとみなす。
 */
function githubPath(url: string | null): string | undefined {
  const pattern = /^https?:\/\/(?:www\.)?github\.com\/([^/?#]+(?:\/[^/?#]+)?)/i;
  return pattern
    .exec(url ?? "")?.[1]
    ?.replace(/\.git$/i, "")
    .toLowerCase();
}

/**
 * 対象のOSSの寄付先のIDを返す。
 * 所有者のURLだけの寄付先は、ほかのOSSのものかもしれないため、数えずに名前を表示する。
 */
function findRecipients(db: DatabaseSync, target: Target): string[] {
  const slugs = new Set(target.openCollective.map((slug) => slug.toLowerCase()));
  const repositories = new Set(target.repositories.map((name) => name.toLowerCase()));
  const owners = new Set([...repositories].map((name) => name.split("/")[0]!));

  const found: string[] = [];
  const sameOwner: string[] = [];
  const rows = db.prepare("SELECT id, slug, repository_url AS url FROM recipients ORDER BY slug");
  for (const { id, slug, url } of rows.all() as {
    id: string;
    slug: string;
    url: string | null;
  }[]) {
    const path = githubPath(url);
    const isNamed = slugs.delete(slug.toLowerCase());
    if (isNamed || (path && repositories.has(path))) found.push(id);
    else if (path && owners.has(path)) sameOwner.push(slug);
  }

  if (slugs.size > 0) {
    console.log(`openCollectiveに、寄付が1件もない名前があります: ${[...slugs].join("、")}`);
  }
  if (sameOwner.length > 0) {
    console.log(
      "リポジトリの所有者のURLだけを登録している寄付先があります。" +
        `このOSSへの寄付として数えるときは、対象のファイルのopenCollectiveに書いてください: ${sameOwner.join("、")}`,
    );
  }
  if (found.length === 0) console.log("対象のOSSの寄付先が、見つかりませんでした。");
  return found;
}

// --------------------------------------------------
// 寄付の読み取り
// --------------------------------------------------

/**
 * 期間の寄付を、月、寄付した人、寄付先ごとに合計して読む。
 * 匿名のもの、登録していない人のもの、返金されたものは除く。
 * recipientsがあれば、その寄付先だけにする。
 */
function* readSponsorships(
  db: DatabaseSync,
  {
    range,
    target,
    recipients,
  }: { range: TimeRange; target: Target | null; recipients: string[] | undefined },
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
       WHERE d.created_at >= ? AND d.created_at < ? AND d.refunded = 0
         AND donors.incognito = 0 AND donors.guest = 0
         ${recipients ? "AND recipients.id IN (SELECT value FROM json_each(?))" : ""}
       GROUP BY month, donors.id, recipients.id
       ORDER BY month, donor, recipient`,
    )
    .iterate(range.since, range.until, ...(recipients ? [JSON.stringify(recipients)] : []));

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

  const command = fetchCommand(period);
  const db = readDatabase(database, command);
  try {
    const { range, label } = resolveRange(period, coverage(db), command);
    const recipients = target ? findRecipients(db, target) : undefined;
    return { contributions: [...readSponsorships(db, { range, target, recipients })], label };
  } finally {
    db.close();
  }
}
