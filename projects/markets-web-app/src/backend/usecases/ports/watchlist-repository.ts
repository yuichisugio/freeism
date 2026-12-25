/** 本人のウォッチリストの保存先。 */
export interface WatchlistRepository {
  /**
   * オークションを追加する。登録済みなら何も変えない。
   * オークションが存在するかを返す。
   */
  add(userId: string, auctionId: string): Promise<boolean>;
  /** オークションを外す。登録がなければ何も変えない。 */
  remove(userId: string, auctionId: string): Promise<void>;
}
