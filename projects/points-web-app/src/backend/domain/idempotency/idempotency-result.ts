/**
 * 完了した結果を再送に返す期間（完了した確定から24時間）。
 * 再送で延長しない。
 * 分配・訂正の続きを完了した結果は、完了を保存した時点から数える。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */
export const IDEMPOTENCY_RESULT_TTL_MS = 86_400_000;

/**
 * `Idempotency-Key`を要求する操作の種別。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export const IDEMPOTENCY_OPERATIONS = [
  "EVALUATION_CRITERION_CREATE",
  "POINT_PACKAGE_CREATE",
  "DIRECT_EVALUATION_COMMIT",
  "MONTHLY_EVALUATION_SETTING_COMMIT",
  "TRANSFER_COMMIT",
  "EXCHANGE_COMMIT",
  "CLAIM_COMMIT",
  "EVALUATION_CRITERION_CSV_COMMIT",
  "POINT_PACKAGE_CSV_COMMIT",
  "DIRECT_EVALUATION_CSV_COMMIT",
  "MONTHLY_EVALUATION_SETTING_CSV_COMMIT",
  "EXCHANGE_RATE_CSV_COMMIT",
  "TRANSFER_CSV_COMMIT",
  "EXCHANGE_CSV_COMMIT",
  "ANNOUNCEMENT_SEND",
  "SETTINGS_RESTORE_COMMIT",
  "SETTLEMENT_DEBIT",
] as const;

export type IdempotencyOperation = (typeof IDEMPOTENCY_OPERATIONS)[number];

/**
 * 結果を識別する範囲の持ち主。
 * 本人の操作は操作者のユーザーID、精算は呼び出し元のClient IDとする。
 */
export type IdempotencyOwner = { userId: string } | { clientId: string };

/**
 * 同じ要求の再送を見分ける範囲。
 */
export interface IdempotencyScope {
  owner: IdempotencyOwner;
  operation: IdempotencyOperation;
  idempotencyKey: string;
}

/**
 * 再送に返す、確定した操作の結果。
 * `expiresAt`が`null`の結果は未完了で、完了するまで期限で消さない。
 */
export interface IdempotencyResult<TData = unknown> {
  scope: IdempotencyScope;
  requestHash: string;
  status: number;
  resultId: string | null;
  data: TData;
  createdAt: number;
  expiresAt: number | null;
  followUpPending: boolean;
}

/**
 * 保存済みの結果。
 * `id`は、続きの行が結果を参照するIDとする。
 */
export interface StoredIdempotencyResult<TData = unknown> extends IdempotencyResult<TData> {
  id: string;
}

/**
 * 確定した操作の結果を作る。
 * 完了した結果は確定から24時間有効とし、未完了の結果は期限を持たない。
 * `followUpPending`は、確定済みの操作から続く分配・訂正が残るかを表す。
 */
export function createIdempotencyResult<TData>(input: {
  scope: IdempotencyScope;
  requestHash: string;
  status: number;
  resultId: string | null;
  data: TData;
  committedAt: number;
  completed: boolean;
  followUpPending: boolean;
}): IdempotencyResult<TData> {
  const { committedAt, completed, ...result } = input;
  return {
    ...result,
    createdAt: committedAt,
    expiresAt: completed ? committedAt + IDEMPOTENCY_RESULT_TTL_MS : null,
  };
}
