/**
 * 1回のWorkerの実行で、まだ使えるD1の呼び出しの回数。
 * 分配・訂正の続きを、上限の手前で止めるかの判定に使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
export interface D1CallBudget {
  /**
   * 上限までの残りの呼び出しの回数を返す。
   */
  remainingCalls(): number;
}
