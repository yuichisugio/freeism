/**
 * Stack Overflowのデータを、評価から読むための決まり。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「取得とデータベース」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { type Coverage, type Period, periodArguments } from "../common/period.ts";
import { fetchScope, type Target } from "../common/target.ts";
import { tagOrDayCoverage } from "../common/units.ts";

/** 最初の質問がある年。 */
const FIRST_YEAR = 2008;

/** タグの単位の名前を、最初の年からlastYearまで返す。 */
export function tagUnits(tags: string[], lastYear: number): string[] {
  const years = Array.from({ length: lastYear - FIRST_YEAR + 1 }, (_, index) => FIRST_YEAR + index);
  return tags.flatMap((tag) => years.map((year) => `${tag}/${year}`));
}

/** 期間と対象の評価に要る回答を、取得するコマンドを返す。 */
export function fetchCommand(period: Period, target: Target | null): string {
  const { tags } = fetchScope(target, "stackOverflowTags", period);
  const targetOption = tags ? " --target {対象のファイル}" : "";
  return `node src/infra/stack-overflow/fetch.ts ${periodArguments(period)}${targetOption}`;
}

/** 取得が終わっている期間を返す。 */
export function coverage(db: DatabaseSync, target: Target | null = null): Coverage {
  const tags = target?.stackOverflowTags.map((tag) => tag.toLowerCase()) ?? [];
  // 取得は、その年までの単位をすべて足す。
  // 読んだ年はタグごとに違うため、いちばん新しい年を、タグごとに調べる。
  const lastYear = db.prepare(
    `SELECT MAX(substr(name, -4)) AS year FROM units
     WHERE kind = 'tag' AND substr(name, 1, length(name) - 5) = ?`,
  );
  const names = tags.flatMap((tag) =>
    tagUnits([tag], Number(lastYear.get(tag)!.year ?? FIRST_YEAR)),
  );
  return tagOrDayCoverage(db, names);
}
