/**
 * dev.toの記事の評価の設定。
 *
 * @see ../common/article-evaluation.ts
 * @see ./evaluate.test.ts
 */
import { devToSource } from "../../infra/dev-to/source.ts";
import type { ArticleEvaluation } from "../common/article-evaluation.ts";
import config from "./config.json" with { type: "json" };

export const devToEvaluation: ArticleEvaluation = {
  source: devToSource,
  topicItem: "devToTags",
  config: config.article,
};
