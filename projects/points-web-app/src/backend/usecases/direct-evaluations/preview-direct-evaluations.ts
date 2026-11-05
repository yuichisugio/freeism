import {
  confirmationOf,
  type DirectEvaluationConfirmation,
  type DirectEvaluationInput,
} from "../../domain/direct-evaluations/direct-evaluation";
import {
  type DirectEvaluationPlanningDependencies,
  planDirectEvaluationsOfCriterion,
  validationHashOf,
} from "./plan-direct-evaluations";

/**
 * 確認の応答の1件。
 * 受取人の自動分配で渡る額は、譲渡の確認と同じく返さない。
 */
export type DirectEvaluationPreviewEntry = Omit<DirectEvaluationConfirmation, "recipient" | "memo">;

/**
 * 登録する直接評価を計画し、各件の照合結果・受領状態と、登録で送り返す`validationHash`を返す。
 * 何も書かない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1direct-evaluationspreview
 * @see ../../http/routes/direct-evaluation-routes.worker.test.ts
 */
export async function previewDirectEvaluations(
  deps: DirectEvaluationPlanningDependencies,
  {
    actorId,
    evaluationCriterionId,
    entries,
  }: { actorId: string; evaluationCriterionId: string; entries: readonly DirectEvaluationInput[] },
): Promise<{ entries: DirectEvaluationPreviewEntry[]; validationHash: string }> {
  const planned = await planDirectEvaluationsOfCriterion(deps, {
    actorId,
    evaluationCriterionId,
    entries: entries.map((input, index) => ({ index, input })),
  });
  const confirmations = planned.map(confirmationOf);
  return {
    entries: confirmations.map(previewEntryOf),
    validationHash: await validationHashOf(evaluationCriterionId, confirmations),
  };
}

/**
 * 件の確認項目から、確認の応答に返さない宛先の入力とメモを外す。
 * CSVの確認の行も同じ項目にする。
 */
export function previewEntryOf({
  recipient: _recipient,
  memo: _memo,
  ...entry
}: DirectEvaluationConfirmation): DirectEvaluationPreviewEntry {
  return entry;
}
