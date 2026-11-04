/**
 * 評価軸の利用状態。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export const EVALUATION_CRITERION_STATUSES = ["ACTIVE", "INACTIVE"] as const;

export type EvaluationCriterionStatus = (typeof EVALUATION_CRITERION_STATUSES)[number];

/**
 * 評価軸のポイントを配るときの分配方式。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export const AUTO_DISTRIBUTION_MODES = ["OWN_SHARE", "ADDITIONAL_ISSUANCE"] as const;

export type AutoDistributionMode = (typeof AUTO_DISTRIBUTION_MODES)[number];
