import type {
  IdempotencyScope,
  StoredIdempotencyResult,
} from "../../domain/idempotency/idempotency-result";

/**
 * 再送に返す確定結果の保存先。
 * 新しい結果は、各業務の保存操作が業務変更と同じ一括確定で保存する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */
export interface IdempotencyResultRepository {
  /**
   * 同じ識別範囲の有効な結果を返す。
   * 有効な結果は、未完了の結果と、現在時刻が有効期限より前の結果とする。
   */
  findActive<TData>(
    scope: IdempotencyScope,
    now: number,
  ): Promise<StoredIdempotencyResult<TData> | null>;

  /**
   * 現在時刻で期限切れの結果を、有効期限の古い順に上限件数まで消す。
   * 未完了の結果は期限を持たないため消さない。
   */
  deleteExpired(now: number, limit: number): Promise<void>;
}
