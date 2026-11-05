/**
 * 認証基盤が保存する、期限付きの検証情報とセッションの保存先。
 * OAuthのstate・認可コード・DPoP proofの再送防止の記録（`verification`）、client assertionの再送防止の記録（`oauth_client_assertion`）、ログインのセッション（`session`）を扱う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */
export interface AuthVerificationRepository {
  /**
   * 現在時刻で期限切れの検証情報を、有効期限の古い順に上限件数まで消し、消した件数を返す。
   */
  deleteExpired(now: number, limit: number): Promise<number>;

  /**
   * 現在時刻で期限切れのclient assertionの再送防止の記録を、有効期限の古い順に上限件数まで消し、消した件数を返す。
   */
  deleteExpiredClientAssertions(now: number, limit: number): Promise<number>;

  /**
   * 現在時刻で期限切れのセッションを、有効期限の古い順に上限件数まで消し、消した件数を返す。
   */
  deleteExpiredSessions(now: number, limit: number): Promise<number>;
}
