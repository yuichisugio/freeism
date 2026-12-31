/**
 * 記事のサービスごとの違いを、評価とはてなブックマークの取得へ渡す型。
 * データベースには、同じ名前の列を持つarticles、article_topics、authorsの表がある。
 *
 * @see ../zenn/source.ts
 * @see ../qiita/source.ts
 */
import type { DatabaseSync } from "node:sqlite";

import type { Coverage, Period } from "./period.ts";

export type ArticleSource = {
  service: "zenn" | "qiita";
  /** 執筆者のページは、{origin}/{執筆者の名前}になる。 */
  origin: string;
  /** 期間の記事を取得するコマンドを返す。 */
  fetchCommand(period: Period, options?: { hasTarget: boolean }): string;
  /** 取得が終わっている期間を返す。 */
  coverage(db: DatabaseSync): Coverage;
};
