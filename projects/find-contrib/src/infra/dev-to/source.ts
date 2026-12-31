/**
 * dev.toの記事を、評価とはてなブックマークの取得から読むための設定。
 *
 * @see ../common/article-source.ts
 * @see ./crawl.test.ts
 */
import type { ArticleSource } from "../common/article-source.ts";
import { periodArguments } from "../common/period.ts";
import { fetchScope } from "../common/target.ts";
import { tagOrDayCoverage } from "../common/units.ts";
import { ORIGIN } from "./api.ts";

export const devToSource: ArticleSource = {
  service: "dev-to",
  origin: ORIGIN,
  fetchCommand: (period, target) => {
    const { tags } = fetchScope(target, "devToTags", period);
    const targetOption = tags ? " --target {対象のファイル}" : "";
    return `node src/infra/dev-to/fetch.ts ${periodArguments(period)}${targetOption}`;
  },
  coverage: (db, target) =>
    tagOrDayCoverage(db, target?.devToTags.map((tag) => tag.toLowerCase()) ?? []),
};
