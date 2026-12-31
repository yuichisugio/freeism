/**
 * GitHubの評価で共通の、数える人の条件と、貢献の作り方。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「数えるものと満点」「出力」
 * @see ../code-github/evaluate.test.ts
 * @see ../translation-github/evaluate.test.ts
 * @see ../vulnerability-github/evaluate.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import type { TimeRange } from "../../infra/common/period.ts";
import type { Target } from "../../infra/common/target.ts";
import type { Contribution } from "./contribution.ts";

export const ORIGIN = "https://github.com";

/**
 * 数える人だけにする、usersの表の条件。
 * コミットの作者は、Botでも種別がUserになるため、名前でも除く。
 */
export const IS_PERSON = "users.type = 'User' AND users.login NOT LIKE '%[bot]'";

/** 1件をそのまま満点とする貢献を作る。 */
export function githubContribution({
  user,
  userId,
  ...rest
}: {
  kind: string;
  target: string | null;
  user: string;
  userId: number;
  url: string;
  date: string;
  max: number;
}): Contribution {
  const { kind, target, url, date, max } = rest;
  return {
    kind,
    service: "github",
    target,
    user,
    userId: String(userId),
    userUrl: `${ORIGIN}/${user}`,
    github: user,
    url,
    date,
    count: null,
    max,
    degree: 1,
    points: max,
  };
}

/**
 * リポジトリの中の貢献を、日時の順に読む。
 * selectは、repository_id、user_id、path（リポジトリのURLに続く部分）、dateを返すSELECT。
 * 対象のファイルがなければ、targetをリポジトリの名前にする。
 */
export function* readRepositoryContributions(
  db: DatabaseSync,
  {
    kind,
    max,
    select,
    parameters,
    target,
  }: {
    kind: string;
    max: number;
    select: string;
    parameters: TimeRange & Record<string, string>;
    target: Target | null;
  },
): Generator<Contribution> {
  const rows = db
    .prepare(
      `SELECT found.path, found.date, repositories.name AS repository,
         users.id AS user_id, users.login
       FROM (${select}) found
         JOIN repositories ON repositories.id = found.repository_id
         JOIN users ON users.id = found.user_id
       WHERE ${IS_PERSON}
       ORDER BY found.date, repository, found.path, users.login`,
    )
    .iterate(parameters);
  for (const row of rows) {
    yield githubContribution({
      kind,
      target: target?.name ?? (row.repository as string),
      user: row.login as string,
      userId: row.user_id as number,
      url: `${ORIGIN}/${row.repository}/${row.path}`,
      date: row.date as string,
      max,
    });
  }
}

/**
 * 1人、1リポジトリ、1日の最初のコミットだけにするSELECTを作る。
 * fromは、コミットの表と、絞る条件。
 */
export const firstCommitOfDay = (from: string) => `
  SELECT repository_id, author_id AS user_id, 'commit/' || oid AS path, committed_at AS date
  FROM (
    SELECT *, ROW_NUMBER() OVER (
      PARTITION BY repository_id, author_id, substr(committed_at, 1, 10)
      ORDER BY committed_at, oid
    ) AS position
    FROM ${from}
      AND author_id IS NOT NULL AND committed_at >= :since AND committed_at < :until
  )
  WHERE position = 1
`;
