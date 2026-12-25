import { createPrefixedId } from "../ids/prefixed-id";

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
 * `id`は、続きの行が結果を参照するIDとする。
 * `followUpPending`は確定済みの操作から続く分配・訂正が残るか、`inputPending`は要求本文にだけある未確定の件が残るかを表す。
 * `expiresAt`が`null`の結果は未完了で、完了するまで期限で消さない。
 */
export interface IdempotencyResult<TData = unknown> {
  id: string;
  scope: IdempotencyScope;
  requestHash: string;
  status: number;
  resultId: string | null;
  data: TData;
  createdAt: number;
  expiresAt: number | null;
  followUpPending: boolean;
  inputPending: boolean;
}

/**
 * 結果の進み具合。
 * 応答の`data.completion`に返す値とする。
 */
export type IdempotencyCompletion = "COMPLETED" | "INCOMPLETE";

/**
 * 結果の残りの有無。
 */
type IdempotencyPending = Pick<IdempotencyResult, "followUpPending" | "inputPending">;

/**
 * 続きと要求本文の残りがどちらもなければ`COMPLETED`、どちらかがあれば`INCOMPLETE`を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
export function completionOf({
  followUpPending,
  inputPending,
}: IdempotencyPending): IdempotencyCompletion {
  return followUpPending || inputPending ? "INCOMPLETE" : "COMPLETED";
}

/**
 * 確定した操作の結果を作る。
 * 完了した結果は確定から24時間有効とし、未完了の結果は期限を持たない。
 * @see ./idempotency-result.test.ts
 */
export function createIdempotencyResult<TData>({
  committedAt,
  ...result
}: {
  scope: IdempotencyScope;
  requestHash: string;
  status: number;
  resultId: string | null;
  data: TData;
  committedAt: number;
} & IdempotencyPending): IdempotencyResult<TData> {
  return {
    id: createPrefixedId("idem"),
    ...result,
    createdAt: committedAt,
    expiresAt: expiresAtOf(result, committedAt),
  };
}

/**
 * 複数の単位で確定する操作の、次の単位を確定した後の結果を返す。
 * IDと作成日時は保ち、残りがなくなった結果は、その単位の確定から24時間有効とする。
 * @see ./idempotency-result.test.ts
 */
export function progressIdempotencyResult<TData>(
  result: IdempotencyResult<TData>,
  { data, committedAt, ...pending }: { data: TData; committedAt: number } & IdempotencyPending,
): IdempotencyResult<TData> {
  return { ...result, ...pending, data, expiresAt: expiresAtOf(pending, committedAt) };
}

/**
 * 続きを登録しなかった確定の結果を、同じ一括確定で続きを終えた保存先の結果に合わせる。
 * 要求本文に残りがある結果は完了にしないため、変わるのは続きの有無だけになる。
 * 残りのない結果は期限と`completion`も変わるため、そのまま返し、冪等な実行に続きを確かめて読み直させる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
export function withoutFollowUp<TData>(result: IdempotencyResult<TData>): IdempotencyResult<TData> {
  return result.inputPending ? { ...result, followUpPending: false } : result;
}

// --------------------------------------------------

/**
 * 残りがなければ確定から24時間後を、残りがあれば`null`を有効期限として返す。
 */
function expiresAtOf(pending: IdempotencyPending, committedAt: number): number | null {
  return completionOf(pending) === "COMPLETED" ? committedAt + IDEMPOTENCY_RESULT_TTL_MS : null;
}
