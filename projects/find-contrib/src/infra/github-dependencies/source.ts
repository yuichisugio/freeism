/**
 * 取得したスター数と依存を、評価と分配から読むための決まり。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「スター数と依存」
 * @see ./source.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { CommandError } from "../common/command.ts";
import { readDatabase } from "../common/database.ts";
import { nextMonth } from "../common/period.ts";
import type { Target } from "../common/target.ts";

const FETCH_COMMAND = "node src/infra/github-dependencies/fetch.ts --target {対象のファイル}";

/** 1つのファイルに書かれた、直接の依存。 */
export type Dependency = {
  /** そのファイルがある対象のリポジトリの名前。 */
  source: string;
  path: string;
  manager: string;
  package: string;
  /** 依存先の{owner}/{repo}。分からなければnull。 */
  repository: string | null;
};

type Repository = { id: string; name: string; stars: number };

/**
 * 書かれた名前のリポジトリを、重なりを除いて返す。
 * fetchedSinceより後に取得していないものがあれば、取得のコマンドを示すエラーを投げる。
 */
function findRepositories(db: DatabaseSync, names: string[], fetchedSince = ""): Repository[] {
  const find = db.prepare(
    `SELECT id, repositories.name, stars FROM repository_names
     JOIN repositories ON id = repository_id WHERE repository_names.name = ? AND fetched_at >= ?`,
  );
  const found = new Map<string, Repository>();
  const missing: string[] = [];
  for (const name of names) {
    const repository = find.get(name.toLowerCase(), fetchedSince) as Repository | undefined;
    if (repository) found.set(repository.id, repository);
    else missing.push(name);
  }
  if (missing.length > 0) {
    throw new CommandError(
      `${fetchedSince && `${fetchedSince}（UTC）以降に`}取得していないリポジトリがあります: ${missing.join("、")}\n先に取得してください: ${FETCH_COMMAND}`,
    );
  }
  return [...found.values()];
}

/**
 * 対象のリポジトリの、今の名前とスター数を返す。
 * monthが終わってから取得していなければ、取得のコマンドを示すエラーを投げる。
 */
export function readRepositories(
  database: string,
  target: Target,
  month: string,
): { name: string; stars: number }[] {
  const db = readDatabase(database, FETCH_COMMAND);
  try {
    return findRepositories(db, target.repositories, `${nextMonth(month)}-01`).map(
      ({ name, stars }) => ({ name, stars }),
    );
  } finally {
    db.close();
  }
}

/** 書かれた名前のリポジトリの、今の名前と、直接の依存を返す。 */
export function readDependencies(
  database: string,
  names: string[],
): { repositories: string[]; dependencies: Dependency[] } {
  const db = readDatabase(database, FETCH_COMMAND);
  try {
    const repositories = findRepositories(db, names);
    const dependencies = db
      .prepare(
        `SELECT name AS source, path, manager, package, repository FROM dependencies
         JOIN repositories ON id = repository_id
         WHERE repository_id IN (SELECT value FROM json_each(?))
         ORDER BY source, path, manager, package`,
      )
      .all(JSON.stringify(repositories.map(({ id }) => id)))
      .map((row) => ({ ...row }) as Dependency);
    return { repositories: repositories.map(({ name }) => name), dependencies };
  } finally {
    db.close();
  }
}
