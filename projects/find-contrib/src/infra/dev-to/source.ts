/**
 * dev.toの記事を、評価とはてなブックマークの取得から読むための設定。
 *
 * @see ../common/article-source.ts
 * @see ./crawl.test.ts
 */
import type { ArticleSource } from "../common/article-source.ts";
import { periodArguments } from "../common/period.ts";
import { tagOrDayCoverage } from "../common/units.ts";
import { ORIGIN } from "./api.ts";

/** 日ごとの取得で、全期間とみなす最初の月。 */
const FIRST_MONTH = "2015-01";

export const devToSource: ArticleSource = {
  service: "dev-to",
  origin: ORIGIN,
  fetchCommand: (period, target) => {
    const hasTags = Boolean(target?.devToTags.length);
    if (period.all && !hasTags) {
      return `node src/infra/dev-to/fetch.ts --from ${FIRST_MONTH} --to {最後の月}`;
    }
    const targetOption = hasTags ? " --target {対象のファイル}" : "";
    return `node src/infra/dev-to/fetch.ts ${periodArguments(period)}${targetOption}`;
  },
  coverage: (db, target) =>
    tagOrDayCoverage(db, target?.devToTags.map((tag) => tag.toLowerCase()) ?? [], FIRST_MONTH),
};
