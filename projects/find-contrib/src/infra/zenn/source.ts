/**
 * Zennの記事を、評価とはてなブックマークの取得から読むための設定。
 *
 * @see ../common/article-source.ts
 */
import type { ArticleSource } from "../common/article-source.ts";
import { roundCoverage } from "../common/units.ts";
import { ORIGIN } from "./api.ts";

export const zennSource: ArticleSource = {
  service: "zenn",
  origin: ORIGIN,
  // 月を指定して読めないため、いつも全期間を読む。
  // 対象があれば、そのトピックも読む。
  fetchCommand: (_period, { hasTarget } = { hasTarget: false }) =>
    `node src/infra/zenn/fetch.ts --all${hasTarget ? " --target {対象のファイル}" : ""}`,
  coverage: roundCoverage,
};
