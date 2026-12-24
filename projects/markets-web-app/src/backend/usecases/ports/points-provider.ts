/** 設定に書いたPointsの接続先。 */
export interface PointsProvider {
  /** Better Authの認証元のID。`points-{id}`とする。 */
  providerId: string;
  displayName: string;
  /** 新しい出品を受け付けるか。 */
  acceptsNewAuctions: boolean;
}
