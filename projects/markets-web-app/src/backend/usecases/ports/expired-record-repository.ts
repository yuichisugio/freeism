/**
 * 期限の切れた一時的な記録の削除。
 * どの操作も、`now`の時点で期限が切れた行だけを古い順に`limit`件まで削除し、削除した件数を返す。
 */
export interface ExpiredRecordRepository {
  deleteIdempotencyResults(now: Date, limit: number): Promise<number>;
  /** 認証の途中で使う検証値を削除する。 */
  deleteVerifications(now: Date, limit: number): Promise<number>;
  deleteSessions(now: Date, limit: number): Promise<number>;
}
