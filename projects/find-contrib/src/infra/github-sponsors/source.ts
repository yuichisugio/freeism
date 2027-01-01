/**
 * GitHub Sponsorsのデータを、評価から読むための決まり。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「取得とデータベース」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import type { Coverage } from "../common/period.ts";
import type { Target } from "../common/target.ts";
import { namedCoverage, roundCoverage } from "../common/units.ts";

/** 期間と対象の評価に要るデータを、取得するコマンドを返す。 */
export function fetchCommand(target: Target | null): string {
  const targetOption = target ? " --target {対象のファイル}" : "";
  return `node src/infra/github-sponsors/fetch.ts${targetOption}`;
}

/** 対象のリポジトリの名前を、小文字で返す。 */
export const repositoryNames = (target: Target): string[] => [
  ...new Set(target.repositories.map((name) => name.toLowerCase())),
];

/** 対象のリポジトリの支援先の、IDを返す。 */
export function maintainerIds(db: DatabaseSync, target: Target): number[] {
  return db
    .prepare(
      `SELECT DISTINCT sponsored_id FROM repository_maintainers
       WHERE repository IN (SELECT value FROM json_each(?))`,
    )
    .all(JSON.stringify(repositoryNames(target)))
    .map((row) => row.sponsored_id as number);
}

/**
 * 取得が終わっている期間を返す。
 * 対象がなければ、最後まで終わった回で決める。
 * 対象があれば、リポジトリと、その支援先を、すべて読んでいるかで決める。
 */
export function coverage(db: DatabaseSync, target: Target | null): Coverage {
  if (!target) return roundCoverage(db);

  const repositories = namedCoverage(db, "repository", repositoryNames(target));
  const ids = maintainerIds(db, target).map(String);
  if (ids.length === 0) return repositories;
  const sponsorables = namedCoverage(db, "sponsorable", ids);
  const ends = [repositories, sponsorables].flatMap(({ all }) => all?.to ?? []);
  return {
    all: ends.length === 2 ? { from: "", to: ends.toSorted()[0]! } : undefined,
    missing: (from, to) =>
      [...new Set([repositories, sponsorables].flatMap((one) => one.missing(from, to)))].toSorted(),
  };
}
