import type {
  IdempotencyResult,
  IdempotencyScope,
  StoredIdempotencyResult,
} from "../../domain/idempotency/idempotency-result";
import type { AdvanceDistributionDependencies } from "../distribution/advance-distribution";
import { continueFollowUpsOfResult } from "../distribution/continue-follow-ups";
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
 * 未完了の結果の再送で、続きを進めるための依存と、その要求のD1の呼び出しの予算。
 */
export interface FollowUpContinuation {
  dependencies: AdvanceDistributionDependencies;
  budget: D1CallBudget;
}

/**
 * 続きを進めた後に、結果を読み直す呼び出し回数。
 */
const RESULT_REREAD_CALLS = 1;

/**
 * 同じ識別範囲に有効な結果があれば、その結果を返し、なければ操作を実行する。
 * `execute`は、業務変更と`createIdempotencyResult()`で作った結果を同じ一括確定で保存し、その結果を返す。
 * 保存済みの結果と要求内容が違えば`IDEMPOTENCY_KEY_REUSED`とする。
 * 保存済みの結果に続きが残れば、続きを進めてから読み直した結果を返す。
 * 分配・訂正の続きを登録する操作は`followUps`を渡し、登録しない操作は渡さない。
 * 同じキーの要求が先に確定して自身の確定が全件取り消された場合も、先に確定した結果を照合する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#業務変更の一括確定
 * @see ./execute-idempotently.worker.test.ts
 * @see ../distribution/continue-follow-ups.worker.test.ts
 */
export async function executeIdempotently<TData>(
  results: IdempotencyResultRepository,
  request: IdempotentRequest,
  execute: () => Promise<IdempotencyResult<TData>>,
  followUps?: FollowUpContinuation,
): Promise<IdempotencyResult<TData>> {
  const stored = await results.findActive<TData>(request.scope, request.now);
  if (stored !== null) return replay(results, stored, request, followUps);
  try {
    return await execute();
  } catch (error) {
    const committed = await results.findActive<TData>(request.scope, request.now);
    if (committed === null) throw error;
    return replay(results, committed, request, followUps);
  }
}

// --------------------------------------------------

/**
 * 保存済みの結果を、同じ内容の要求の再送として返す。
 * 続きが残る結果は、続きを進めて、`data.completion`を更新した結果を読み直して返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
async function replay<TData>(
  results: IdempotencyResultRepository,
  stored: StoredIdempotencyResult<TData>,
  { scope, requestHash, now }: IdempotentRequest,
  followUps: FollowUpContinuation | undefined,
): Promise<IdempotencyResult<TData>> {
  if (stored.requestHash !== requestHash) throw new UsecaseError("IDEMPOTENCY_KEY_REUSED");
  if (!stored.followUpPending || followUps === undefined) return stored;
  const { dependencies, budget } = followUps;
  await continueFollowUpsOfResult(
    dependencies,
    stored.id,
    { remainingCalls: () => budget.remainingCalls() - RESULT_REREAD_CALLS },
    now,
  );
  // 未完了の結果は期限を持たず、完了にした結果は完了の時刻（今以降）から24時間有効なため、必ず読み直せる。
  return (await results.findActive<TData>(scope, now))!;
}
