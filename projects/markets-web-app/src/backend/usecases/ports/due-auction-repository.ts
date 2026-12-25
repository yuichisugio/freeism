/** 期限の来た処理が残っている、オークションの検索。 */
export interface DueAuctionRepository {
  /**
   * `now`の時点で開始・終了・精算の期限を過ぎたオークションのIDを、期限の古い順に`limit`件まで返す。
   * 終了時刻を過ぎて即時購入の結果を待つオークションは、精算の次の試行時刻だけで判断する。
   */
  findDueIds(now: Date, limit: number): Promise<string[]>;
}
