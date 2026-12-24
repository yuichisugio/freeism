/** 出品者か落札者が、取引の相手に付ける評価。 */
export interface NewTradeReview {
  settlementId: string;
  winnerUserId: string;
  reviewerUserId: string;
  /** 評価される人。 */
  revieweeUserId: string;
  rating: number;
  comment: string;
}

/** 相互評価の書き込み。 */
export interface TradeReviewRepository {
  /**
   * 評価を保存し、同じ人が付けた評価があれば置き換える。
   * 初めての評価では、評価された人への通知も同時に作る。
   * 精算が確定していなければ、何も保存せず`undefined`を返す。
   */
  replace(review: NewTradeReview): Promise<{ rating: number; comment: string } | undefined>;
}
