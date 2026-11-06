/**
 * 再開の確認の結果。
 * 評価軸ごとに、再開で引き継ぐ残高・累計評価額を評価軸ID昇順に持つ。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#退会と再開のapi
 */
export interface AccountReopeningPreview {
  points: {
    evaluationCriterionId: string;
    name: string;
    balance: string;
    evaluationTotal: string;
  }[];
}

/**
 * 再開の確定の結果。
 */
export interface ReopenedAccount {
  userId: string;
  pointsStatus: "ACTIVE";
}
