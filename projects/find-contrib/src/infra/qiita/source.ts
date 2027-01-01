/**
 * Qiitaの記事を、評価とはてなブックマークの取得から読むための設定。
 *
 * @see ../common/article-source.ts
 * @see ./crawl.test.ts
 */
import type { ArticleSource } from "../common/article-source.ts";
import { periodArguments } from "../common/period.ts";
import { monthlyCoverage } from "../common/units.ts";
import { ORIGIN } from "./api.ts";

/** 最初の記事がある月。 */
export const FIRST_MONTH = "2011-09";

export const qiitaSource: ArticleSource = {
  service: "qiita",
  origin: ORIGIN,
  fetchCommand: (period) => `node src/infra/qiita/fetch.ts ${periodArguments(period)}`,
  coverage: (db) => monthlyCoverage(db, "day", FIRST_MONTH),
};
