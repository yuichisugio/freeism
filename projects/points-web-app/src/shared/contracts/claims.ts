/**
 * 受領の確認の結果。
 * 元評価（`EVALUATION`）と分配待ち額（`DISTRIBUTION`）の対象と、評価軸ごとの集計・受領の前後の残高を持つ。
 * 再分配・訂正による本人の増減は、確定の応答だけが返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1meclaimspreview
 */
export interface ClaimPreview {
  items: {
    firstLedgerEntryId: string;
    kind: "EVALUATION" | "DISTRIBUTION";
    evaluationCriterionId: string;
    evaluationMonth: string;
    currentAmount: string;
  }[];
  byEvaluationCriterion: {
    evaluationCriterionId: string;
    evaluationCriterionName: string;
    claimAmount: string;
    positiveCount: number;
    negativeCount: number;
    totalCount: number;
    balanceBefore: string;
    balanceAfter: string;
  }[];
  validationHash: string;
}

/**
 * 受領の確定の結果。
 * 同じキーの再送にも、そのキーで受領した件数と評価軸別の受領を返す。
 * `distributionDeltaAmount`は、受領に続く再分配・訂正でこれまでに確定した本人の増減の合計とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1meclaims
 */
export interface ClaimResult {
  claimedCount: number;
  byEvaluationCriterion: {
    evaluationCriterionId: string;
    claimAmount: string;
    positiveCount: number;
    negativeCount: number;
    totalCount: number;
    distributionDeltaAmount: string;
  }[];
  completion: "COMPLETED" | "INCOMPLETE";
}
