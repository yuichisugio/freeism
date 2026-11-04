import type { PointAccountSummary } from "../../domain/points/point-account";

/**
 * 本人と評価軸の口座の読み出し。
 * 口座は、評価軸の現在の名前・利用状態・公開設定・最新の最小単位と、本人の金額の公開範囲とともに返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export interface PointAccountRepository {
  /**
   * 本人の全口座を、評価軸ID昇順に返す。
   * 0・負の額と、非公開・停止中の評価軸の口座も含める。
   */
  listByUser(userId: string): Promise<PointAccountSummary[]>;

  /**
   * 本人と評価軸の口座を返す。
   * 口座がなければ`null`を返す。
   */
  find(userId: string, evaluationCriterionId: string): Promise<PointAccountSummary | null>;
}
