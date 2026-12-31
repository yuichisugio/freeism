/**
 * github.dbを読んで、PR、直接コミット、レビュー、Issue、回答の点を付ける。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「計算式」「出力」
 * @see ./evaluate.test.ts
 */
import { readDatabase } from "../../infra/common/database.ts";
import { type Period, periodLabel, resolveRange } from "../../infra/common/period.ts";
import type { Target } from "../../infra/common/target.ts";
import { coverage, fetchCommand, findRepositories, parseScope } from "../../infra/github/source.ts";
import type { Contribution } from "../common/contribution.ts";
import { firstOfDay, readRepositoryContributions } from "../common/github.ts";
import config from "./config.json" with { type: "json" };

type Kind = keyof typeof config;
export const KINDS = Object.keys(config) as Kind[];

const IN_SCOPE = "repository_id IN (SELECT value FROM json_each(:repositories))";
/** 期間の条件を作る。 */
const during = (column: string) => `${column} >= :since AND ${column} < :until`;

/** 種類ごとの、数えるもの。 */
const SELECTS: Record<Kind, string> = {
  pull_request: `
    SELECT repository_id, author_id AS user_id, 'pull/' || number AS path, merged_at AS date
    FROM pull_requests WHERE ${IN_SCOPE} AND ${during("merged_at")}
  `,
  direct_commit: firstOfDay(`
    SELECT repository_id, author_id AS user_id, 'commit/' || oid AS path, committed_at AS date
    FROM commits
    WHERE ${IN_SCOPE} AND ${during("committed_at")} AND via_pull_request = 0 AND parent_count < 2
  `),
  // 自分のPRへのレビューを除く。
  review: `
    SELECT repository_id, reviewer_id AS user_id, 'pull/' || number AS path, merged_at AS date
    FROM pull_requests JOIN reviews USING (repository_id, number)
    WHERE ${IN_SCOPE} AND ${during("merged_at")} AND reviewer_id IS NOT author_id
  `,
  completed_issue: `
    SELECT repository_id, author_id AS user_id, 'issues/' || number AS path, closed_at AS date
    FROM issues WHERE ${IN_SCOPE} AND ${during("closed_at")}
  `,
  // 自分の質問への回答を除く。
  discussion_answer: `
    SELECT repository_id, author_id AS user_id,
      'discussions/' || number || '#discussioncomment-' || comment_id AS path, chosen_at AS date
    FROM discussion_answers
    WHERE ${IN_SCOPE} AND ${during("chosen_at")} AND author_id IS NOT asker_id
  `,
};

/**
 * 期間のコードの貢献と、表示する期間を返す。
 * データが足りなければ、足りないものと取得のコマンドを表示するエラーを投げる。
 */
export function evaluateCode({
  database,
  period,
  target,
  minStars,
}: {
  database: string;
  period: Period;
  target: Target | null;
  minStars?: string;
}): { contributions: Contribution[]; label: string } {
  const scope = parseScope(target, minStars);
  if (target?.repositories.length === 0) {
    console.log("対象のファイルのrepositoriesが空のため、0件になります。");
    return { contributions: [], label: periodLabel(period) };
  }

  const command = fetchCommand(period, scope);
  const db = readDatabase(database, command);
  try {
    const ids = findRepositories(db, scope, command).map(({ id }) => id);
    const reads = ids.map((id) => ({ id, path: "" }));
    const { range, label } = resolveRange(period, coverage(db, reads), command);
    const parameters = { ...range, repositories: JSON.stringify(ids) };
    const contributions: Contribution[] = [];
    for (const kind of KINDS) {
      const { max } = config[kind];
      const options = { kind, max, select: SELECTS[kind], parameters, target };
      for (const found of readRepositoryContributions(db, options)) contributions.push(found);
    }
    return { contributions, label };
  } finally {
    db.close();
  }
}
