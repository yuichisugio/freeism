/**
 * 月別評価方式の設定の評価方式。
 * `DIRECT`は直接評価、`SUBSTITUTION`は代用元の評価軸の評価に係数を掛けた代用評価とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 */
export const MONTHLY_EVALUATION_MODES = ["DIRECT", "SUBSTITUTION"] as const;

export type MonthlyEvaluationMode = (typeof MONTHLY_EVALUATION_MODES)[number];

/**
 * 一度の要求で試算・確定できる月の数の上限。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価代用のapi
 */
export const MONTHLY_EVALUATION_SETTING_ITEM_LIMIT = 12;

/**
 * 代用元の評価軸の表示。
 * 非公開で閲覧者が管理できない代用元は、名前とIDを隠す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionid
 */
export type SubstitutionSourceView =
  | { hidden: false; evaluationCriterionId: string; name: string }
  | { hidden: true };

/**
 * 代用元の評価軸を、閲覧者に見せる形にする。
 * 公開の軸か、閲覧者が管理できる軸なら名前とIDを返し、それ以外は隠す。
 * 付与先の管理権限とは別に、代用元の管理権限で判定する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionid
 */
export function describeSubstitutionSource(source: {
  id: string;
  name: string;
  isPublic: boolean;
  manageable: boolean;
}): SubstitutionSourceView {
  return source.isPublic || source.manageable
    ? { hidden: false, evaluationCriterionId: source.id, name: source.name }
    : { hidden: true };
}
