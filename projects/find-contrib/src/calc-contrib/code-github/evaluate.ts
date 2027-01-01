/**
 * github.dbを読んで、19種類の活動の点を付ける。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「GitHubでの活動の点」「出力」
 * @see ./evaluate.test.ts
 */
import { readDatabase } from "../../infra/common/database.ts";
import { type Period, periodLabel, resolveRange } from "../../infra/common/period.ts";
import type { Target } from "../../infra/common/target.ts";
import { coverage, fetchCommand, findRepositories, parseScope } from "../../infra/github/source.ts";
import type { Amounts, Contribution } from "../common/contribution.ts";
import { DAY, firstOf, IS_PERSON, readRepositoryContributions } from "../common/github.ts";
import config from "./config.json" with { type: "json" };
import { type Kind, KINDS, score } from "./factors.ts";

// --------------------------------------------------
// 条件
// --------------------------------------------------

const IN_SCOPE = "repository_id IN (SELECT value FROM json_each(:repositories))";
/** 期間の条件を作る。 */
const during = (column: string) => `${column} >= :since AND ${column} < :until`;

/** config.jsonに書いた、自動化のアカウント。 */
const EXCLUDED = `
  SELECT id FROM users WHERE login COLLATE NOCASE IN (SELECT value FROM json_each(:excluded))
`;
/** Botと、自動化のアカウント。 */
const AUTOMATED = `SELECT id FROM users WHERE NOT (${IS_PERSON}) OR id IN (${EXCLUDED})`;
/** PRへの活動を1件にまとめる単位。 */
const BY_PULL_REQUEST = `CASE WHEN author_id IN (${AUTOMATED}) THEN ${DAY} ELSE path END`;

// --------------------------------------------------
// 数えるもの
// --------------------------------------------------

/** 期間の、1行を1件とする活動。 */
const activities = (kind: Kind) => `
  SELECT repository_id, actor_id AS user_id, path, acted_at AS date,
    subject_created_at AS started_at, characters, good, bad
  FROM activities WHERE ${IN_SCOPE} AND kind = '${kind}' AND ${during("acted_at")}
`;

/**
 * 期間にレビューのあったPRの、1人ずつの、最初のレビューの日時と、すべてのレビューの量。
 * 最初のレビューが期間の外のものも含む。
 */
const REVIEWERS = firstOf(
  `SELECT repository_id, actor_id AS user_id, path, acted_at AS date, subject,
     characters, good, bad
   FROM activities WHERE kind = 'review' AND (repository_id, subject) IN (
     SELECT repository_id, subject FROM activities
     WHERE ${IN_SCOPE} AND kind = 'review' AND ${during("acted_at")}
   )`,
  "subject",
  { firsts: ["subject"], sums: ["characters", "good", "bad"] },
);

/**
 * 種類ごとの、数えるもの。
 * started_atは元の件が作られた日時、responded_atは対応した日時、authored_atは作業した日時。
 * responded_atとauthored_atがなければ、dateを使う。
 */
const SELECTS: Record<Kind, string> = {
  pull_request: `
    SELECT repository_id, author_id AS user_id, 'pull/' || number AS path, merged_at AS date,
      lines, characters, good, bad
    FROM pull_requests WHERE ${IN_SCOPE} AND ${during("merged_at")}
  `,
  // PRの番号からコミットを探す索引がないため、コミットからPRを探す。
  co_author: firstOf(
    `SELECT repository_id, commit_authors.author_id AS user_id, 'pull/' || number AS path,
       merged_at AS date, commits.lines, commits.characters
     FROM commits
       CROSS JOIN pull_requests USING (repository_id)
       CROSS JOIN commit_authors USING (repository_id, oid)
     WHERE ${IN_SCOPE} AND number = pull_request_number AND ${during("merged_at")}
       AND parent_count < 2 AND commit_authors.author_id IS NOT pull_requests.author_id`,
    "path",
    { sums: ["lines", "characters"] },
  ),
  direct_commit: firstOf(
    `SELECT repository_id, author_id AS user_id, 'commit/' || oid AS path, committed_at AS date,
       authored_at, lines, characters
     FROM commits JOIN commit_authors USING (repository_id, oid)
     WHERE ${IN_SCOPE} AND ${during("committed_at")}
       AND pull_request_number = 0 AND parent_count < 2`,
    DAY,
    { firsts: ["authored_at"], sums: ["lines", "characters"] },
  ),
  opened_pull_request: `
    SELECT repository_id, author_id AS user_id, 'pull/' || number AS path, created_at AS date,
      characters, good, bad, state
    FROM pull_requests WHERE ${IN_SCOPE} AND ${during("created_at")}
  `,
  review: firstOf(
    `SELECT repository_id, user_id, path, date, author_id, created_at AS started_at,
       lines, reviewers.characters, reviewers.good, reviewers.bad
     FROM (${REVIEWERS}) reviewers JOIN pull_requests USING (repository_id)
     WHERE number = CAST(substr(subject, length('pull/') + 1) AS INTEGER)
       AND ${during("date")} AND user_id IS NOT author_id`,
    BY_PULL_REQUEST,
    { firsts: ["started_at"], sums: ["lines", "characters", "good", "bad"] },
  ),
  pull_request_close: firstOf(
    `SELECT repository_id, closer_id AS user_id, 'pull/' || number AS path, closed_at AS date,
       author_id, created_at AS started_at, lines, characters
     FROM pull_requests
     WHERE ${IN_SCOPE} AND ${during("closed_at")} AND closer_id IS NOT author_id`,
    BY_PULL_REQUEST,
    { firsts: ["started_at"], sums: ["lines", "characters"] },
  ),
  issue: `
    SELECT repository_id, author_id AS user_id, 'issues/' || number AS path, created_at AS date,
      characters, good, bad, state
    FROM issues WHERE ${IN_SCOPE} AND ${during("created_at")}
  `,
  completed_issue: `
    SELECT repository_id, author_id AS user_id, 'issues/' || number AS path, closed_at AS date,
      characters, good, bad
    FROM issues WHERE ${IN_SCOPE} AND ${during("closed_at")} AND state = 'COMPLETED'
  `,
  issue_close: `
    SELECT repository_id, closer_id AS user_id, 'issues/' || number AS path, closed_at AS date,
      created_at AS started_at, characters
    FROM issues
    WHERE ${IN_SCOPE} AND ${during("closed_at")}
      AND closed_automatically = 0 AND closer_id IS NOT author_id
  `,
  discussion: `
    SELECT repository_id, author_id AS user_id, 'discussions/' || number AS path,
      created_at AS date, characters, good, bad, state
    FROM discussions WHERE ${IN_SCOPE} AND ${during("created_at")}
  `,
  discussion_answer: `
    SELECT repository_id, answerer_id AS user_id,
      'discussions/' || number || '#discussioncomment-' || answer_id AS path, chosen_at AS date,
      created_at AS started_at, answered_at AS responded_at,
      answer_characters AS characters, answer_good AS good, answer_bad AS bad
    FROM discussions
    WHERE ${IN_SCOPE} AND ${during("chosen_at")} AND answerer_id IS NOT author_id
  `,
  release: firstOf(activities("release"), DAY, { sums: ["characters", "good", "bad"] }),
  comment: activities("comment"),
  label: activities("label"),
  assign: activities("assign"),
  reaction: `${activities("reaction")} AND actor_id IS NOT author_id`,
  // 期間より前のフォークも読み、1人の最初のものだけを数える。
  fork: `
    SELECT * FROM (${firstOf(
      `SELECT repository_id, actor_id AS user_id, path, acted_at AS date
       FROM activities WHERE ${IN_SCOPE} AND kind = 'fork'`,
      "NULL",
    )})
    WHERE ${during("date")}
  `,
  star: activities("star"),
  // 日時がないため、全期間（sinceが空）のときだけ、期間の最後の日に数える。
  watch: `
    SELECT repository_id, actor_id AS user_id, path, date(:until, '-1 day') || 'T00:00:00Z' AS date
    FROM activities WHERE ${IN_SCOPE} AND kind = 'watch' AND :since = ''
  `,
};

// --------------------------------------------------
// 点
// --------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * fromからtoまでの日数を、24時間ごとに数えて返す。
 * toが前なら、0とする。
 */
const daysBetween = (from: string, to: string) =>
  Math.max(0, Math.floor((Date.parse(to) - Date.parse(from)) / DAY_MS));

/** SELECTSの列と、リポジトリが作られた日時。 */
type Row = Amounts & {
  date: string;
  state?: string;
  started_at?: string | null;
  responded_at?: string;
  authored_at?: string;
  repository_created_at: string;
};

/** 1行の日時を日数に直して、点を求める。 */
function scoreRow(kind: Kind, row: Row) {
  const { date, started_at, responded_at = date, authored_at = date } = row;
  return score(kind, {
    ...row,
    days: started_at ? daysBetween(started_at, responded_at) : undefined,
    repositoryDays: daysBetween(row.repository_created_at, authored_at),
  });
}

/**
 * 期間のGitHubでの活動の貢献と、表示する期間を返す。
 * データが足りなければ、足りないものと取得のコマンドを表示するエラーを投げる。
 */
export function evaluateCode({
  database,
  period,
  target,
  minStars,
  kinds = KINDS,
}: {
  database: string;
  period: Period;
  target: Target | null;
  minStars?: string;
  /** 数える種類。 */
  kinds?: Kind[];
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
    const parameters = {
      ...range,
      repositories: JSON.stringify(ids),
      excluded: JSON.stringify(config.excludedUsers),
    };
    const contributions: Contribution[] = [];
    for (const kind of kinds) {
      const found = readRepositoryContributions(db, {
        kind,
        max: config.kinds[kind].max,
        select: `SELECT * FROM (${SELECTS[kind]}) WHERE user_id NOT IN (${EXCLUDED})`,
        parameters,
        target,
        scoreOf: (row) => scoreRow(kind, row as Row),
      });
      for (const contribution of found) contributions.push(contribution);
    }
    return { contributions, label };
  } finally {
    db.close();
  }
}
