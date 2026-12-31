/**
 * Open Collectiveのデータを、評価から読むための決まり。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「取得とデータベース」
 * @see ./crawl.test.ts
 */
import type { DatabaseSync } from "node:sqlite";

import { type Coverage, type Period, periodArguments } from "../common/period.ts";
import { monthlyCoverage } from "../common/units.ts";

/** 最初の寄付がある月。 */
export const FIRST_MONTH = "2015-12";

/** 期間の寄付を取得するコマンドを返す。 */
export const fetchCommand = (period: Period) =>
  `node src/infra/open-collective/fetch.ts ${periodArguments(period)}`;

/** 取得が終わっている期間を返す。 */
export const coverage = (db: DatabaseSync): Coverage => monthlyCoverage(db, "month", FIRST_MONTH);
