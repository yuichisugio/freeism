/**
 * 訂正の契機の進み具合の保存先。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 */
export interface CorrectionTriggerRepository {
  /**
   * 冪等性の結果が作った未完了の契機のIDを、位置`(referenceAt, id)`の古い順に上限件数まで返す。
   */
  listOpenTriggerIds(filter: { idempotencyResultId: string; limit: number }): Promise<string[]>;
}
