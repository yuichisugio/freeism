/** 結果を再送の照合に使える期間。確定から24時間とする。 */
export const IDEMPOTENCY_RETENTION_MS = 86_400_000;

/** `Idempotency-Key`を必須とする操作の種別。 */
export type IdempotentOperation =
  | "AUCTION_CREATE"
  | "AUCTION_IMPORT"
  | "BID_PLACE"
  | "BUY_NOW"
  | "ANNOUNCEMENT_SEND";

/** 同じ操作の再送と見なす範囲。 */
export interface IdempotencyScope {
  actorUserId: string;
  operation: IdempotentOperation;
  idempotencyKey: string;
}

/** 初回の応答の状態コードと`data`。 */
export interface IdempotentOutcome<Data = unknown> {
  responseStatus: 200 | 201 | 202;
  /** そのままJSONにする値。 */
  data: Data;
}

/**
 * 保存する操作の結果。
 * 業務変更を保存するポートがこれを受け取り、業務変更と同じ原子処理で保存する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#idempotency_result
 */
export interface IdempotencyRecord extends IdempotencyScope, IdempotentOutcome {
  payloadHash: string;
  createdAt: Date;
}

/** 保存済みの操作の結果を読む。 */
export interface IdempotencyResultRepository {
  /** `now`の時点で期限が切れていない結果を探す。 */
  findValid(
    scope: IdempotencyScope,
    now: Date,
  ): Promise<(IdempotentOutcome & { payloadHash: string }) | undefined>;
}
