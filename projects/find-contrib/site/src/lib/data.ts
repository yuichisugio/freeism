/**
 * site/public/data/のJSONの形。
 * commands/export-site.tsが書き、サイトのページが読む。
 * 点は小数6桁に丸めてある。
 * @see ../../../src/oss-contributor-ranking/commands/export-site.ts
 */
import type { RankingResult } from "../../../src/oss-contributor-ranking/commands/calculate.ts";
import type { Formula } from "../../../src/oss-contributor-ranking/core/formula.ts";
import type { Contribution, PersonScore } from "../../../src/oss-contributor-ranking/core/score.ts";
import type { Language } from "../../../src/oss-contributor-ranking/core/types.ts";

// --------------------------------------------------
// summary.json
// --------------------------------------------------

/**
 * 全体の情報。
 * publishableは、公開前の自動の確認に合格したことを表す。
 * ossCountは言語ごとの対象の数の合計。
 * unassignedRatioとhiddenRatioは、OSSの点の合計に占める割合（0から1）。
 */
export type Summary = {
  id: string;
  publishable: boolean;
  formula: Formula;
  languages: { id: Language; label: string; budget: number; ossCount: number; peopleCount: number }[];
  peopleCount: number;
  ossCount: number;
  unassignedRatio: number;
  hiddenRatio: number;
};

// --------------------------------------------------
// top/{all|言語}.json、oss/{言語}.json、lists.json
// --------------------------------------------------

/** 順位表の1行。 */
export type TopEntry = { rank: number; login: string; points: number };

/**
 * 対象のOSSの1件。
 * activityは総活動量、unassignedとhiddenは点。
 * partialは、コミットとIssueの片方だけ取れたことを表す。
 */
export type OssEntry = {
  repository: string;
  points: number;
  directDependents: number;
  activity: number;
  stars: number;
  unassigned: number;
  hidden: number;
  syncedAt: string | null;
  partial: boolean;
};

/** 除外などの一覧。 */
export type Lists = Pick<
  RankingResult,
  "excluded" | "merged" | "unmapped" | "unavailable" | "partial" | "automation"
>;

// --------------------------------------------------
// users/{000–fff}.json
// --------------------------------------------------

/**
 * 1人の1つのOSSの内訳。
 * activityはOSSの総活動量、ossPointsはOSSの点。
 */
export type UserContribution = Contribution & {
  activity: number;
  ossPoints: number;
  syncedAt: string | null;
};

/** 1人の結果。 */
export type UserResult = Omit<PersonScore, "contributions"> & { contributions: UserContribution[] };

/**
 * 分割した1ファイル。
 * キーは小文字のGitHub名。
 */
export type UserShard = Record<string, UserResult>;
