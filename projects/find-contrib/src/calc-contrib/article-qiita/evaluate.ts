/**
 * Qiitaの記事の評価の設定。
 *
 * @see ../common/article-evaluation.ts
 * @see ./evaluate.test.ts
 */
import { qiitaSource } from "../../infra/qiita/source.ts";
import type { ArticleEvaluation } from "../common/article-evaluation.ts";
import config from "./config.json" with { type: "json" };

export const qiitaEvaluation: ArticleEvaluation = {
  source: qiitaSource,
  topicItem: "qiitaTags",
  config: config.article,
};
