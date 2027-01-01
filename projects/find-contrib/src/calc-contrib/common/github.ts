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

/** firstOfで、1日（UTC）を1件にまとめる単位。 */
export const DAY = "substr(date, 1, 10)";

/**
 * 1人、1リポジトリ、unitごとの、最初の1件にまとめるSELECTを作る。
 * selectは、readRepositoryContributionsに渡すものと同じ列を返すSELECT。
 * firstsの列は最初の1件のものを残し、sumsの列は、まとめた全部の合計にする。
 * MIN()が1つだけあるSELECTでは、まとめない列が、最も小さい行のものになる。
 *
 * @see https://www.sqlite.org/lang_select.html#bareagg
 */
export const firstOf = (
  select: string,
  unit: string,
  { firsts = [], sums = [] }: { firsts?: string[]; sums?: string[] } = {},
) => `
  SELECT ${[
    "repository_id, user_id, path, date, MIN(date || path) AS first",
    ...firsts,
    ...sums.map((column) => `SUM(${column}) AS ${column}`),
  ].join(", ")}
  FROM (${select})
  GROUP BY repository_id, user_id, ${unit}
`;

/**
 * リポジトリの中の貢献を、日時の順に読む。
 * selectは、repository_id、user_id、path（リポジトリのURLに続く部分）、dateを返すSELECT。
 * 対象のファイルがなければ、targetをリポジトリの名前にする。
 * scoreOfは、selectのすべての列とrepository_created_atから、点を求める。
 * 省くと、満点にする。
 */
export function* readRepositoryContributions(
  db: DatabaseSync,
  {
    kind,
    max,
    select,
    parameters,
    target,
    scoreOf,
  }: {
    kind: string;
    max: number;
    select: string;
    parameters: TimeRange & Record<string, string>;
    target: Target | null;
    scoreOf?: (
      row: Record<string, unknown>,
    ) => Pick<Contribution, "degree" | "points" | "factors" | "amounts">;
  },
): Generator<Contribution> {
  const rows = db
    .prepare(
      `SELECT found.*, repositories.name AS repository,
         repositories.created_at AS repository_created_at, users.login
       FROM (${select}) found
         JOIN repositories ON repositories.id = found.repository_id
         JOIN users ON users.id = found.user_id
       WHERE ${IS_PERSON}
       ORDER BY found.date, repository, found.path, users.login`,
    )
    .iterate(parameters);
  for (const row of rows) {
    yield {
      ...githubContribution({
        kind,
        target: target?.name ?? (row.repository as string),
        user: row.login as string,
        userId: row.user_id as number,
        url: [ORIGIN, row.repository, row.path].filter(Boolean).join("/"),
        date: row.date as string,
        max,
      }),
      ...scoreOf?.(row),
    };
  }
}
