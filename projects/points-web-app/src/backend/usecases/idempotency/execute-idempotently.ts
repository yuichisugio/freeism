import type {
  IdempotencyResult,
  IdempotencyScope,
} from "../../domain/idempotency/idempotency-result";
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
 * 同じ識別範囲に有効な結果があれば、その結果を返し、なければ操作を実行する。
 * `execute`は、業務変更と`createIdempotencyResult()`で作った結果を同じ一括確定で保存し、その結果を返す。
 * 保存済みの結果と要求内容が違えば`IDEMPOTENCY_KEY_REUSED`とする。
 * 同じキーの要求が先に確定して自身の確定が全件取り消された場合も、先に確定した結果を照合する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#業務変更の一括確定
 * @see ./execute-idempotently.worker.test.ts
 */
export async function executeIdempotently<TData>(
  results: IdempotencyResultRepository,
  request: IdempotentRequest,
  execute: () => Promise<IdempotencyResult<TData>>,
): Promise<IdempotencyResult<TData>> {
  const stored = await results.findActive<TData>(request.scope, request.now);
  if (stored !== null) return replay(stored, request.requestHash);
  try {
    return await execute();
  } catch (error) {
    const committed = await results.findActive<TData>(request.scope, request.now);
    if (committed === null) throw error;
    return replay(committed, request.requestHash);
  }
}

// --------------------------------------------------

/**
 * 保存済みの結果を、同じ内容の要求の再送として返す。
 * 未完了の結果の続きは、分割確定の処理を加える段階で進める。
 */
function replay<TData>(
  stored: IdempotencyResult<TData>,
  requestHash: string,
): IdempotencyResult<TData> {
  if (stored.requestHash !== requestHash) throw new UsecaseError("IDEMPOTENCY_KEY_REUSED");
  return stored;
}
