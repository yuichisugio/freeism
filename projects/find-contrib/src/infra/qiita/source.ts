/**
 * Qiitaの記事を、評価とはてなブックマークの取得から読むための設定。
 *
 * @see ../common/article-source.ts
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import type { ArticleSource } from "../common/article-source.ts";
import { type Coverage, monthsBetween, periodArguments } from "../common/period.ts";
import { ORIGIN } from "./api.ts";

/** 最初の記事がある月。 */
export const FIRST_MONTH = "2011-09";

/** すべての日を読み終えた月を返す。 */
export function finishedMonths(db: DatabaseSync): string[] {
  return db
    .prepare(
      `SELECT substr(name, 1, 7) AS month FROM units WHERE kind = 'day'
       GROUP BY month HAVING COUNT(*) = COUNT(fetched_at) ORDER BY month`,
    )
    .all()
    .map((row) => row.month as string);
}

/**
 * 月ごとに、すべての日を読み終えたかで、取得が終わっている期間を返す。
 * 全期間は、取得を始めた最後の月までとし、途中で止めた取得を終わったとみなさない。
 */
function coverage(db: DatabaseSync): Coverage {
  const finished = finishedMonths(db);
  const { last } = db
    .prepare("SELECT MAX(substr(name, 1, 7)) AS last FROM units WHERE kind = 'day'")
    .get() as { last: string | null };
  return {
    all: last === null ? undefined : { from: FIRST_MONTH, to: last },
    missing: (from, to) => monthsBetween(from, to).filter((month) => !finished.includes(month)),
  };
}

export const qiitaSource: ArticleSource = {
  service: "qiita",
  origin: ORIGIN,
  fetchCommand: (period) => `node src/infra/qiita/fetch.ts ${periodArguments(period)}`,
  coverage,
};
