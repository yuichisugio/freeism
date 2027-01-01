/**
 * Zennの記事の評価の設定。
 *
 * @see ../common/article-evaluation.ts
 * @see ./evaluate.test.ts
 */
import { unfinishedUnits } from "../../infra/common/units.ts";
import { zennSource } from "../../infra/zenn/source.ts";
import type { ArticleEvaluation } from "../common/article-evaluation.ts";
import config from "./config.json" with { type: "json" };

export const zennEvaluation: ArticleEvaluation = {
  source: zennSource,
  topicItem: "zennTopics",
  config: config.article,
  // 記事の応答にトピックがなく、トピックごとの一覧を別に読むため。
  unreadTopics: (db, topics) => unfinishedUnits(db, "topic", topics),
};
