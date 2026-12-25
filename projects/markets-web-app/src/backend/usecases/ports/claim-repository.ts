/** 発行した落札証明が指す、精算と落札者。 */
export interface ClaimRecord {
  claimId: string;
  settlementId: string;
  winnerUserId: string;
}

/** 外部EC向けの落札証明の読み書き。トークンは、ハッシュだけを受け取る。 */
export interface ClaimRepository {
  /**
   * 落札証明を保存し、`claimId`を返す。
   * 発行済みであれば、同じ`claimId`のまま`tokenHash`を置き換える。
   */
  save(claim: { settlementId: string; winnerUserId: string; tokenHash: string }): Promise<string>;
  /** 一致する落札証明がなければ`undefined`を返す。 */
  find(claimId: string): Promise<ClaimRecord | undefined>;
  /** 一致する落札証明がなければ`undefined`を返す。 */
  findByTokenHash(tokenHash: string): Promise<ClaimRecord | undefined>;
}
