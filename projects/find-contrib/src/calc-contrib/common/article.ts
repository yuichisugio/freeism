/**
 * 記事の絞り込みと採点。
 * Zenn、Qiita、dev.toの評価で使う。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「対象の指定」「評価」
 * @see ./article.test.ts
 */
import type { Target } from "../../infra/common/target.ts";
import type { Contribution } from "./contribution.ts";
import { degree } from "./score.ts";

/** データベースから読んだ記事1件。 */
export type Article = {
  url: string;
  title: string;
  user: string;
  userId: string | null;
  userUrl: string;
  github: string | null;
  /** UTCの日時。 */
  publishedAt: string;
  /** いいねなどの反応と、はてなブックマークの合計。 */
  reactions: number;
  /** 対象のトピックかタグが付いているか。 */
  hasTopic: boolean;
};

// --------------------------------------------------
// 題名の名前
// --------------------------------------------------

/**
 * keywordを単語として探す正規表現にする。
 * 前後が半角の英数字でなければ、単語とみなす。
 */
function keywordPattern(keyword: string): RegExp {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![0-9A-Za-z])${escaped}(?![0-9A-Za-z])`, "i");
}

/** 題名に、keywordsのどれかが単語としてあるかを返す。 */
export function hasKeyword(title: string, keywords: string[]): boolean {
  return keywords.map(keywordPattern).some((pattern) => pattern.test(title));
}

// --------------------------------------------------
// 採点
// --------------------------------------------------

/**
 * 記事を貢献にして返す。
 * targetがあれば、トピックか題名が一致する記事だけを数える。
 */
export function articleContributions(
  articles: Iterable<Article>,
  {
    service,
    config,
    target,
  }: {
    service: string;
    config: { max: number; half: number };
    target: Target | null;
  },
): Contribution[] {
  const contributions: Contribution[] = [];
  for (const article of articles) {
    // keywordsが配列でなければ、トピックが一致する記事でもエラーにするため、先に題名を調べる。
    if (target && !hasKeyword(article.title, target.keywords) && !article.hasTopic) continue;
    const articleDegree = degree(article.reactions, config.half);
    contributions.push({
      kind: "article",
      service,
      target: target?.name ?? null,
      user: article.user,
      userId: article.userId,
      userUrl: article.userUrl,
      github: article.github,
      url: article.url,
      date: article.publishedAt,
      count: article.reactions,
      max: config.max,
      degree: articleDegree,
      points: config.max * articleDegree,
    });
  }
  return contributions;
}
