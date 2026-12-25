/** 退会の結果。 */
export type AccountClosure =
  | { outcome: "CLOSED" }
  /** 進行中の取引があり、何も変えなかった。 */
  | { outcome: "BLOCKED"; blockingAuctionIds: string[] }
  /** 重なった退会が先に確定していた。 */
  | { outcome: "ALREADY_CLOSED" };

/** 退会と再開の保存先。 */
export interface AccountStatusRepository {
  /** 進行中の取引がないことの確認と、本人だけのデータの削除を、1つの原子処理で確定する。 */
  close(userId: string): Promise<AccountClosure>;
  /** 退会済みの本人を、同じ`user.id`のまま利用中に戻す。 */
  reopen(userId: string): Promise<void>;
}
