import type BigNumber from "bignumber.js";

import { formatAmount } from "../money/amount";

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
 * 非公開の代用元は、名前とIDを隠す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionid
 */
export type SubstitutionSourceView =
  | { hidden: false; evaluationCriterionId: string; name: string }
  | { hidden: true };

/**
 * 代用元の評価軸を、閲覧者に見せる形にする。
 * 公開の軸なら名前とIDを返す。
 * 非公開の軸は、閲覧者がその軸を管理できても隠す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionid
 */
export function describeSubstitutionSource(source: {
  id: string;
  name: string;
  isPublic: boolean;
}): SubstitutionSourceView {
  return source.isPublic
    ? { hidden: false, evaluationCriterionId: source.id, name: source.name }
    : { hidden: true };
}

/**
 * 月別評価方式の設定の1件の表示。
 * 代用評価の月だけが、係数と代用元を持つ。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionid
 */
export type MonthlyEvaluationSettingView = {
  evaluationMonth: string;
  evaluationMode: MonthlyEvaluationMode;
  version: number;
} & ({} | { coefficient: string; source: SubstitutionSourceView });

/**
 * 月別評価方式の設定の1件を、評価軸の詳細とJSONエクスポートが返す形にする。
 * 代用元は`describeSubstitutionSource`で、非公開なら隠す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionid
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1medata-export
 */
export function describeMonthlySetting({
  evaluationMonth,
  evaluationMode,
  version,
  coefficient,
  source,
}: {
  evaluationMonth: string;
  evaluationMode: MonthlyEvaluationMode;
  version: number;
  coefficient: BigNumber | null;
  source: { id: string; name: string; isPublic: boolean } | null;
}): MonthlyEvaluationSettingView {
  return {
    evaluationMonth,
    evaluationMode,
    version,
    ...(coefficient === null || source === null
      ? {}
      : { coefficient: formatAmount(coefficient), source: describeSubstitutionSource(source) }),
  };
}
