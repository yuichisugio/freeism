import {
  describeEvaluationResult,
  type EvaluationResultItem,
} from "../../domain/points/evaluation-result";
import {
  type EvaluationCriterionManagementDependencies,
  findManagedEvaluationCriterion,
} from "../evaluation-criteria/find-managed-evaluation-criterion";
import type {
  EvaluationResultFilters,
  EvaluationResultRepository,
} from "../ports/evaluation-result-repository";

/**
 * 評価結果一覧の1ページの件数。
 */
const EVALUATION_RESULTS_PAGE_SIZE = 20;

/**
 * 評価軸の直接評価・代用評価の結果を、登録日時の新しい順に1ページ返す。
 * 対象軸の管理者と`appAdmin`だけが取得でき、権限の判定は評価軸の管理操作と同じとする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidevaluations
 * @see ../../http/routes/evaluation-result-routes.worker.test.ts
 */
export async function listEvaluationResults(
  {
    evaluationResults,
    ...management
  }: EvaluationCriterionManagementDependencies & { evaluationResults: EvaluationResultRepository },
  {
    evaluationCriterionId,
    actorId,
    page,
    filters,
  }: {
    evaluationCriterionId: string;
    actorId: string;
    page: number;
    filters: EvaluationResultFilters;
  },
): Promise<{
  items: EvaluationResultItem[];
  pageInfo: { page: number; pageSize: number; hasNext: boolean };
}> {
  await findManagedEvaluationCriterion(management, { id: evaluationCriterionId, actorId });
  const rows = await evaluationResults.listRows({
    ...filters,
    evaluationCriterionId,
    offset: (page - 1) * EVALUATION_RESULTS_PAGE_SIZE,
    limit: EVALUATION_RESULTS_PAGE_SIZE + 1,
  });
  return {
    items: rows.slice(0, EVALUATION_RESULTS_PAGE_SIZE).map(describeEvaluationResult),
    pageInfo: {
      page,
      pageSize: EVALUATION_RESULTS_PAGE_SIZE,
      hasNext: rows.length > EVALUATION_RESULTS_PAGE_SIZE,
    },
  };
}
