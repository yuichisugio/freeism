import type { LedgerPosition } from "../../domain/distribution/correction-closure";
import type { D1CallBudget } from "../ports/d1-call-budget";
import {
  advanceDistribution,
  type AdvanceDistributionDependencies,
  type DistributionCompletion,
  writeFollowUpFailure,
} from "./advance-distribution";

/**
 * 続きの元取引の一覧の読み出しの呼び出し回数。
 */
const LIST_READ_CALLS = 1;

/**
 * 冪等性の結果に残る続きを、元取引の位置`(referenceAt, originLedgerEntryId)`の順に進める。
 * 予算に届くか、元取引が未完了で止まったら、そこで`INCOMPLETE`を返し、結果の全元取引を確定したら`COMPLETED`を返す。
 * `COMPLETED`は結果の続きがなくなったことを表し、結果の完了は要求本文の残り（`input_pending`）にもよる。
 * 予算が残っていなければ、D1を呼ばずに`INCOMPLETE`を返す。
 * 操作本体は確定済みのため、続きの読み出しや確定でD1などが失敗しても、構造化ログに残して`INCOMPLETE`を返す。
 * 元取引は操作の種類によらず続きの行から分かるため、どの操作の要求も同じ処理で進める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 * @see ./continue-follow-ups.worker.test.ts
 */
export async function continueFollowUpsOfResult(
  deps: AdvanceDistributionDependencies,
  idempotencyResultId: string,
  budget: D1CallBudget,
  now: number,
): Promise<DistributionCompletion> {
  return (await advanceFollowUpsOfResult(deps, idempotencyResultId, budget, now)).completion;
}

/**
 * `continueFollowUpsOfResult`と同じく結果の続きを進め、進み具合と、この呼び出しで全段階を確定した元取引の数を返す。
 * 結果の訂正の契機が続きを待つ場合に、続きが進んだかで契機を進め直すかを決めるために使う。
 * @see ../corrections/continue-correction-triggers.ts
 */
export async function advanceFollowUpsOfResult(
  deps: AdvanceDistributionDependencies,
  idempotencyResultId: string,
  budget: D1CallBudget,
  now: number,
): Promise<{ completion: DistributionCompletion; completedOrigins: number }> {
  let completedOrigins = 0;
  if (budget.remainingCalls() < LIST_READ_CALLS)
    return { completion: "INCOMPLETE", completedOrigins };
  try {
    for (const originLedgerEntryId of await listOrigins(deps, budget, idempotencyResultId)) {
      const completion = await advanceDistribution(deps, { originLedgerEntryId }, budget, now);
      if (completion === "INCOMPLETE") return { completion, completedOrigins };
      completedOrigins += 1;
    }
    return { completion: "COMPLETED", completedOrigins };
  } catch {
    writeFollowUpFailure(deps, "INTERNAL_ERROR");
    return { completion: "INCOMPLETE", completedOrigins };
  }
}

/**
 * 日次Cronで、全体の続きを元取引の位置`(referenceAt, originLedgerEntryId)`の古い順に、予算の中で進め、全段階を確定した元取引の数を返す。
 * 操作した本人の退会や権限の解除の後も進め、残りは次回の日次実行で進める。
 * 元取引が未完了で止まっても後の元取引へ進み、失敗したら構造化ログに残して後の元取引へ進む。
 * 止まった元取引の続きの行は残るため、その配る軸を計算元にする後の元取引は待機の判定で止まり、位置の順は崩れない。
 * `before`を指定すると、位置がそれより前の元取引だけを進める（要求の続きを待たせる、ほかの要求の続きを進めるときに使う）。
 * 予算が残っていなければ、D1を呼ばずに0を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 * @see ./continue-follow-ups.worker.test.ts
 */
export async function continueAllFollowUps(
  deps: AdvanceDistributionDependencies,
  budget: D1CallBudget,
  now: number,
  before?: LedgerPosition,
): Promise<number> {
  if (budget.remainingCalls() < LIST_READ_CALLS) return 0;
  let completedOrigins = 0;
  for (const originLedgerEntryId of await deps.distributions.listFollowUpOrigins({
    before,
    limit: budget.remainingCalls(),
  })) {
    try {
      if ((await advanceDistribution(deps, { originLedgerEntryId }, budget, now)) === "COMPLETED") {
        completedOrigins += 1;
      }
    } catch {
      writeFollowUpFailure(deps, "INTERNAL_ERROR");
    }
  }
  return completedOrigins;
}

// --------------------------------------------------

/**
 * 続きの元取引を、位置の古い順に読む。
 * 1つの元取引を進めるには1回以上の呼び出しが要るため、予算の残りの回数より多くは読まない。
 * 読んだ全件を確定できたなら、読み残しはない。
 */
function listOrigins(
  { distributions }: AdvanceDistributionDependencies,
  budget: D1CallBudget,
  idempotencyResultId?: string,
): Promise<string[]> {
  return distributions.listFollowUpOrigins({
    idempotencyResultId,
    limit: budget.remainingCalls(),
  });
}
