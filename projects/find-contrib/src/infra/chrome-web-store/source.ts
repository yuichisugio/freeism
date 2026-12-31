/**
 * Chromeウェブストアのデータを、評価から読むための決まり。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「取得とデータベース」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import type { Coverage } from "../common/period.ts";
import { coverageAt } from "../common/units.ts";

/** 取得するコマンドを返す。 */
export const fetchCommand = (hasTarget: boolean) =>
  `node src/infra/chrome-web-store/fetch.ts --all${hasTarget ? " --target {対象のファイル}" : ""}`;

/**
 * 指定したアイテムの取得が終わっている期間を返す。
 * いちばん古く読んだ月の前の月までを、終わったとみなす。
 */
export function targetCoverage(db: DatabaseSync, ids: string[]): Coverage {
  const { count, oldest } = db
    .prepare(
      `SELECT COUNT(fetched_at) AS count, MIN(fetched_at) AS oldest FROM units
       WHERE kind = 'item' AND name IN (SELECT value FROM json_each(?))`,
    )
    .get(JSON.stringify(ids)) as { count: number; oldest: string };
  return coverageAt(count === new Set(ids).size ? oldest : undefined);
}
