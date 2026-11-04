/**
 * 月別評価方式の設定の評価方式。
 * `DIRECT`は直接評価、`SUBSTITUTION`は代用元の評価軸の評価に係数を掛けた代用評価とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 */
export const MONTHLY_EVALUATION_MODES = ["DIRECT", "SUBSTITUTION"] as const;

export type MonthlyEvaluationMode = (typeof MONTHLY_EVALUATION_MODES)[number];
