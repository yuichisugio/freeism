/**
 * 認証基盤が保存する一時的な検証情報（OAuthのstateなど）の保存先。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */
export interface AuthVerificationRepository {
  /**
   * 現在時刻で期限切れの検証情報を、有効期限の古い順に上限件数まで消す。
   */
  deleteExpired(now: number, limit: number): Promise<void>;
}
