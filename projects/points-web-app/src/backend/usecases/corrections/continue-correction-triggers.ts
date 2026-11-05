import {
  type AdvanceDistributionDependencies,
  type DistributionCompletion,
  writeFollowUpFailure,
} from "../distribution/advance-distribution";
import {
  advanceFollowUpsOfResult,
  continueFollowUpsOfResult,
} from "../distribution/continue-follow-ups";
import type { CorrectionTriggerRepository } from "../ports/correction-trigger-repository";
import type { D1CallBudget } from "../ports/d1-call-budget";
import { advanceCorrectionTrigger } from "./advance-correction-trigger";

/**
 * 訂正の契機と分配の続きを進めるための依存。
 * `clock`は、契機が新しい元取引（代用評価の組）を確定する時刻を取る時計とする。
 */
export interface CorrectionContinuationDependencies {
  dependencies: AdvanceDistributionDependencies;
  corrections: CorrectionTriggerRepository;
  clock: () => number;
}

/**
 * 契機の一覧の読み出しの呼び出し回数。
 */
const LIST_READ_CALLS = 1;

/**
 * 冪等性の結果に残る訂正の契機と分配の続きを、進まなくなるまで進める。
 * 結果の契機を位置`(referenceAt, id)`の順に進め、全部を完了したら結果の続き（契機が作った組の分配を含む）を進める。
 * 契機が未完了で止まったら結果の続きを進め、続きの元取引を確定できた間は、契機を進め直す。
 * 結果の全契機と全続きを確定したら`COMPLETED`、残りがあれば`INCOMPLETE`を返し、予算が残っていなければD1を呼ばずに`INCOMPLETE`を返す。
 * 操作本体は確定済みのため、契機を進める処理でD1などが失敗しても、構造化ログに残して`INCOMPLETE`を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ./advance-correction-trigger.worker.test.ts
 */
export async function continueCorrectionTriggersOfResult(
  continuation: CorrectionContinuationDependencies,
  idempotencyResultId: string,
  budget: D1CallBudget,
  now: number,
): Promise<DistributionCompletion> {
  const { dependencies } = continuation;
  for (;;) {
    let triggers: DistributionCompletion;
    try {
      triggers = await advanceTriggersOfResult(continuation, idempotencyResultId, budget, now);
    } catch {
      writeFollowUpFailure(dependencies, "INTERNAL_ERROR");
      return "INCOMPLETE";
    }
    if (triggers === "COMPLETED") {
      return continueFollowUpsOfResult(dependencies, idempotencyResultId, budget, now);
    }
    const { completedOrigins } = await advanceFollowUpsOfResult(
      dependencies,
      idempotencyResultId,
      budget,
      now,
    );
    if (completedOrigins === 0) return "INCOMPLETE";
  }
}

/**
 * 日次Cronで、全体の未完了の契機を位置の古い順に、予算の中で進め、完了した契機の数を返す。
 * 契機が未完了で止まっても後の契機へ進み、失敗したら構造化ログに残して後の契機へ進む。
 * 段階1は位置が前の契機の段階1を待ち、段階2は位置を問わず代用元の軸を変え得る契機の段階1を待つ。
 * 位置が後の契機を待つ契機は、呼び出し側が契機と続きを繰り返して進める。
 * 契機が作った組の分配は、この後の続きの処理で位置の順に進める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 * @see ./advance-correction-trigger.worker.test.ts
 */
export async function continueAllCorrectionTriggers(
  continuation: CorrectionContinuationDependencies,
  budget: D1CallBudget,
  now: number,
): Promise<number> {
  if (budget.remainingCalls() < LIST_READ_CALLS) return 0;
  const triggerIds = await continuation.corrections.listOpenTriggerIds({
    limit: budget.remainingCalls(),
  });
  let completedTriggers = 0;
  for (const triggerId of triggerIds) {
    try {
      if ((await advanceCorrectionTrigger(continuation, triggerId, budget, now)) === "COMPLETED") {
        completedTriggers += 1;
      }
    } catch {
      writeFollowUpFailure(continuation.dependencies, "INTERNAL_ERROR");
    }
  }
  return completedTriggers;
}

// --------------------------------------------------

/**
 * 結果の未完了の契機を、位置の古い順に、未完了で止まるまで進める。
 * 1つの契機を進めるには1回以上の呼び出しが要るため、予算の残りの回数より多くは読まず、読んだ全件を完了できたなら読み残しはない。
 */
async function advanceTriggersOfResult(
  continuation: CorrectionContinuationDependencies,
  idempotencyResultId: string,
  budget: D1CallBudget,
  now: number,
): Promise<DistributionCompletion> {
  if (budget.remainingCalls() < LIST_READ_CALLS) return "INCOMPLETE";
  const triggerIds = await continuation.corrections.listOpenTriggerIds({
    idempotencyResultId,
    limit: budget.remainingCalls(),
  });
  for (const triggerId of triggerIds) {
    if ((await advanceCorrectionTrigger(continuation, triggerId, budget, now)) === "INCOMPLETE") {
      return "INCOMPLETE";
    }
  }
  return "COMPLETED";
}
