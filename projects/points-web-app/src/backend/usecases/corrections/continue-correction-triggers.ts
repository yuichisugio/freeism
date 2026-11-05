import type { DistributionCompletion } from "../distribution/advance-distribution";
import type { D1CallBudget } from "../ports/d1-call-budget";
import type { CorrectionTriggerRepository } from "../ports/correction-trigger-repository";

/**
 * 契機の一覧の読み出しの呼び出し回数。
 */
const LIST_READ_CALLS = 1;

/**
 * 冪等性の結果に残る訂正の契機を、位置`(referenceAt, id)`の順に進める。
 * 結果の全契機を完了したら`COMPLETED`、残りがあれば`INCOMPLETE`を返し、予算が残っていなければD1を呼ばずに`INCOMPLETE`を返す。
 * 契機を進める処理（閉包・掃き出し・組の作成）はまだないため、未完了の契機があれば進めずに`INCOMPLETE`とする。
 * 契機を進める処理は、一覧の各契機をこの関数の中で順に進める形で足す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ../../http/routes/monthly-evaluation-setting-routes.worker.test.ts
 */
export async function continueCorrectionTriggersOfResult(
  corrections: CorrectionTriggerRepository,
  idempotencyResultId: string,
  budget: D1CallBudget,
): Promise<DistributionCompletion> {
  if (budget.remainingCalls() < LIST_READ_CALLS) return "INCOMPLETE";
  const triggerIds = await corrections.listOpenTriggerIds({ idempotencyResultId, limit: 1 });
  return triggerIds.length === 0 ? "COMPLETED" : "INCOMPLETE";
}
