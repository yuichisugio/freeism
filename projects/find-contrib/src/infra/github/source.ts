/**
 * GitHubのデータを、評価から読むための決まり。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「読んだ範囲」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { CommandError } from "../common/command.ts";
import {
  type Coverage,
  lastFinishedMonth,
  monthsBetween,
  type Period,
  periodArguments,
} from "../common/period.ts";
import type { Target } from "../common/target.ts";
import { isCovered } from "./progress.ts";

/** 読むか評価する、リポジトリの範囲。 */
export type RepositoryScope = { target: Target } | { minStars: number };

/** --targetと--min-starsの、どちらか1つを読む。 */
export function parseScope(target: Target | null, minStars: string | undefined): RepositoryScope {
  if ((target === null) === (minStars === undefined)) {
    throw new CommandError("--targetと--min-starsの、どちらか1つを指定してください。");
  }
  if (target) return { target };
  if (!/^[1-9]\d*$/.test(minStars!)) {
    throw new CommandError(`--min-starsは、1以上の整数で指定してください: ${minStars}`);
  }
  return { minStars: Number(minStars) };
}

/** 期間と範囲の評価に要るデータを、取得するコマンドを返す。 */
export function fetchCommand(period: Period, scope: RepositoryScope): string {
  const option = "target" in scope ? "--target {対象のファイル}" : `--min-stars ${scope.minStars}`;
  return `node src/infra/github/fetch.ts ${periodArguments(period)} ${option}`;
}

// --------------------------------------------------
// 対象のリポジトリ
// --------------------------------------------------

/** スター数の一覧の、作られた月ごとの単位の名前。 */
export const listUnit = (minStars: number, month: string) => `${minStars} ${month}`;

/**
 * 名前のリポジトリを、名前の順に返す。
 * 取得していない名前があれば、commandを案内するエラーを投げる。
 */
export function findNamed(
  db: DatabaseSync,
  names: string[],
  command: string,
): { id: string; name: string }[] {
  const find = db.prepare(
    `SELECT id, name FROM repositories
     WHERE id = COALESCE(
       (SELECT repository_id FROM repository_names WHERE name = ?),
       (SELECT id FROM repositories WHERE name = ?)
     )`,
  );
  const found = names.map(
    (name) => find.get(name, name) as { id: string; name: string } | undefined,
  );
  const unknown = names.filter((_, index) => !found[index]);
  if (unknown.length > 0) {
    throw new CommandError(
      `取得していないリポジトリがあります: ${unknown.join("、")}\n先に取得してください: ${command}`,
    );
  }
  return [...new Map(found.map((repository) => [repository!.id, repository!])).values()];
}

/**
 * 範囲のリポジトリを返す。
 * スター数の範囲は、同じ数か、より少ない数の一覧を、最後まで読んでいれば使う。
 */
export function findRepositories(
  db: DatabaseSync,
  scope: RepositoryScope,
  command: string,
): { id: string; name: string }[] {
  if ("target" in scope) return findNamed(db, scope.target.repositories, command);

  const { minStars } = scope;
  const list = db
    .prepare(
      `SELECT CAST(name AS INTEGER) AS stars FROM units
       WHERE kind = 'list' GROUP BY stars
       HAVING stars <= ? AND COUNT(*) = COUNT(fetched_at)`,
    )
    .get(minStars);
  if (!list) {
    throw new CommandError(
      `--min-stars ${minStars}の、リポジトリの一覧がありません。\n先に取得してください: ${command}`,
    );
  }
  return db
    .prepare(
      `SELECT id, name FROM repositories
       WHERE listed_at IS NOT NULL AND stars >= ? ORDER BY stars DESC, name`,
    )
    .all(minStars) as { id: string; name: string }[];
}

// --------------------------------------------------
// 足りる期間
// --------------------------------------------------

/** readsのすべてで、取得が終わっている期間を返す。 */
export function coverage(db: DatabaseSync, reads: { id: string; path: string }[]): Coverage {
  const { count, from, readAt } = db
    .prepare(
      `SELECT COUNT(r.read_at) AS count, MAX(r.from_month) AS "from", MIN(r.read_at) AS readAt
       FROM json_each(?) j
         JOIN reads r ON r.repository_id = j.value ->> 'id' AND r.path = j.value ->> 'path'`,
    )
    .get(JSON.stringify(reads)) as { count: number; from: string; readAt: string };
  if (count < reads.length) return { all: undefined, missing: monthsBetween };

  return {
    all: from === "" ? { from, to: lastFinishedMonth(new Date(readAt)) } : undefined,
    missing: (first, last) =>
      monthsBetween(first, last).filter(
        (month) => !isCovered({ from, readAt }, { from: month, to: month }),
      ),
  };
}
