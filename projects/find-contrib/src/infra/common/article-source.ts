/**
 * 記事のサービスごとの違いを、評価とはてなブックマークの取得へ渡す型。
 * データベースには、同じ名前の列を持つarticles、article_topics、authorsの表がある。
 *
 * @see ../zenn/source.ts
 * @see ../qiita/source.ts
 * @see ../dev-to/source.ts
 */
import type { DatabaseSync } from "node:sqlite";

import type { Coverage, Period } from "./period.ts";
import type { Target } from "./target.ts";

export type ArticleSource = {
  service: "zenn" | "qiita" | "dev-to";
  /** 執筆者のページは、{origin}/{執筆者の名前}になる。 */
  origin: string;
  /** 期間と対象の評価に要る記事を、取得するコマンドを返す。 */
  fetchCommand(period: Period, target?: Target | null): string;
  /** 取得が終わっている期間を返す。 */
  coverage(db: DatabaseSync, target?: Target | null): Coverage;
};
