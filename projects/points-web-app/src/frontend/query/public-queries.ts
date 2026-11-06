import type { EvaluationCriterionBody } from "../../shared/contracts/evaluation-criterion";
import { apiQueryOptions } from "./api-query";

/**
 * 複数の公開画面で使う、Cookieを送らない公開の取得。
 * 同じ対象の取得を画面ごとに組み立てず、同じ`queryKey`で取得結果を共有する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#httpとapi
 */

// --------------------------------------------------

/**
 * 評価軸の詳細と、月別評価方式の1ページの公開の取得。
 * 評価軸のプロフィールと交換倍率の一覧の題名で使い、月別評価方式のページ送り・対象月の絞り込みの間は前のページを表示し続ける。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionid
 */
export function evaluationCriterionQueryOptions(
  evaluationCriterionId: string,
  { page = 1, month }: { page?: number; month?: string } = {},
) {
  return apiQueryOptions<EvaluationCriterionBody>({
    path: `/evaluation-criteria/${encodeURIComponent(evaluationCriterionId)}`,
    body: { page, evaluationMonth: month },
    access: "public",
    keepPreviousPage: true,
  });
}
