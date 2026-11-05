import { CORRECTION_TRIGGER_OPERATIONS } from "../../domain/corrections/correction-trigger";
import type {
  IdempotencyResult,
  IdempotencyScope,
} from "../../domain/idempotency/idempotency-result";
import { continueCorrectionTriggersOfResult } from "../corrections/continue-correction-triggers";
import type {
  AdvanceDistributionDependencies,
  DistributionCompletion,
} from "../distribution/advance-distribution";
import { continueFollowUpsOfResult } from "../distribution/continue-follow-ups";
import type { CorrectionTriggerRepository } from "../ports/correction-trigger-repository";
import type { D1CallBudget } from "../ports/d1-call-budget";
import type { IdempotencyResultRepository } from "../ports/idempotency-result-repository";
import { UsecaseError } from "../usecase-error";

/**
 * `Idempotency-Key`を要求する操作の要求。
 * `requestHash`は、正規化した要求内容のSHA-256とする。
 */
export interface IdempotentRequest {
  scope: IdempotencyScope;
  requestHash: string;
  now: number;
}

/**
 * 結果に残る分配・訂正の続きを進めるための依存と、その実行のD1の呼び出しの予算。
 * `corrections`は、訂正の契機を作る操作の結果に残る契機を進めるために使う。
 */
export interface FollowUpContinuation {
  dependencies: AdvanceDistributionDependencies;
  corrections: CorrectionTriggerRepository;
  budget: D1CallBudget;
}

/**
 * 冪等に実行する操作が使う、結果の保存先と続きの依存。
 * 呼び出しを共通にするため、続きを登録しない操作も`followUps`を渡す。
 */
export interface IdempotencyDependencies {
  results: IdempotencyResultRepository;
  followUps: FollowUpContinuation;
}

/**
 * 冪等に実行する操作。
 * `execute`は、操作本体（複数の単位で確定する操作では最初の単位）の業務変更と、`createIdempotencyResult()`で作った結果を同じ一括確定で保存し、その結果を返す。
 * `resumeNext`は、要求本文に残る次の単位を確定し、`progressIdempotencyResult()`で進めた結果を返す。
 * 予算（`followUps.budget`）が次の単位の確定に足りないなど、確定できる単位がなければ`null`を返す。
 * 単位をまたいで確定する操作だけが持つ。
 */
export interface IdempotentOperation<TData> {
  execute: () => Promise<IdempotencyResult<TData>>;
  resumeNext?: (result: IdempotencyResult<TData>) => Promise<IdempotencyResult<TData> | null>;
}

/**
 * 続きを進めた後に、結果を読み直す呼び出し回数。
 */
const RESULT_REREAD_CALLS = 1;

/**
 * 同じ識別範囲に有効な結果があればその結果から、なければ操作を実行してその結果から、残りを進めて返す。
 * 保存済みの結果と要求内容が違えば`IDEMPOTENCY_KEY_REUSED`とする。
 * 同じキーの要求が先に確定して自身の確定が全件取り消された場合も、先に確定した結果を照合して進める。
 * 残りは、結果に残る分配・訂正の続きを予算まで進め、続きがなくなってから要求本文に残る次の単位を確定する、を進まなくなるまで繰り返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#業務変更の一括確定
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ./execute-idempotently.worker.test.ts
 * @see ../distribution/continue-follow-ups.worker.test.ts
 */
export async function executeIdempotently<TData>(
  deps: IdempotencyDependencies,
  request: IdempotentRequest,
  operation: IdempotentOperation<TData>,
): Promise<IdempotencyResult<TData>> {
  const stored = await deps.results.findActive<TData>(request.scope, request.now);
  if (stored !== null) return advance(deps, verifyRequest(stored, request), request, operation);
  let executed: IdempotencyResult<TData>;
  try {
    executed = await operation.execute();
  } catch (error) {
    const committed = await deps.results.findActive<TData>(request.scope, request.now);
    if (committed === null) throw error;
    return advance(deps, verifyRequest(committed, request), request, operation);
  }
  return advance(deps, executed, request, operation);
}

// --------------------------------------------------

/**
 * 保存済みの結果が、同じ内容の要求のものであることを確かめて返す。
 */
function verifyRequest<TData>(
  stored: IdempotencyResult<TData>,
  { requestHash }: IdempotentRequest,
): IdempotencyResult<TData> {
  if (stored.requestHash !== requestHash) throw new UsecaseError("IDEMPOTENCY_KEY_REUSED");
  return stored;
}

/**
 * 結果の残りを、進まなくなるまで進めて返す。
 * 続きを進めた結果は、`data.completion`と期限が変わり得るため、最後に1回だけ読み直す。
 * 要求本文の残りは、結果の続きが全て確定してから確定し、各件の後続の分配を次の件より先に終える。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
async function advance<TData>(
  { results, followUps }: IdempotencyDependencies,
  initial: IdempotencyResult<TData>,
  { scope, now }: IdempotentRequest,
  { resumeNext }: IdempotentOperation<TData>,
): Promise<IdempotencyResult<TData>> {
  let result = initial;
  let continuedFollowUps = false;
  for (;;) {
    if (result.followUpPending) {
      continuedFollowUps = true;
      const completion = await continueServerWork(followUps, result, now);
      if (completion === "INCOMPLETE" || !result.inputPending) break;
      // 要求本文に残りがある結果は、続きを終えても完了にしないため、変わるのは続きの有無だけになる。
      result = { ...result, followUpPending: false };
    }
    if (!result.inputPending || resumeNext === undefined) break;
    const next = await resumeNext(result);
    if (next === null) break;
    result = next;
    continuedFollowUps = false;
  }
  if (!continuedFollowUps) return result;
  // 未完了の結果は期限を持たず、完了にした結果は完了の時刻（今以降）から24時間有効なため、必ず読み直せる。
  return (await results.findActive<TData>(scope, now))!;
}

/**
 * 結果に残るサーバー側の続きを、最後の読み直しの分を残した予算まで進める。
 * 訂正の契機を作る操作の結果は、結果の契機を位置の順に進めてから、分配の続きを進める。
 * 結果の全契機と全続きを確定したら`COMPLETED`、残りがあれば`INCOMPLETE`を返す。
 * @see ../corrections/continue-correction-triggers.ts
 * @see ../distribution/continue-follow-ups.ts
 */
async function continueServerWork(
  { dependencies, corrections, budget }: FollowUpContinuation,
  { id, scope }: IdempotencyResult,
  now: number,
): Promise<DistributionCompletion> {
  const remaining: D1CallBudget = {
    remainingCalls: () => budget.remainingCalls() - RESULT_REREAD_CALLS,
  };
  if (CORRECTION_TRIGGER_OPERATIONS.has(scope.operation)) {
    const triggers = await continueCorrectionTriggersOfResult(corrections, id, remaining);
    if (triggers === "INCOMPLETE") return "INCOMPLETE";
  }
  return continueFollowUpsOfResult(dependencies, id, remaining, now);
}
