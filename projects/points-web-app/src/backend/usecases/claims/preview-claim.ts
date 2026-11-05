import BigNumber from "bignumber.js";

import { type ClaimKind, claimKindOf } from "../../domain/claims/claim";
import { formatAmount } from "../../domain/money/amount";
import { accountKeyOf } from "../../domain/points/point-account-plan";
import {
  type ClaimPlanningDependencies,
  fetchClaimSource,
  planClaim,
  recipientsOfSource,
} from "./plan-claim";

/**
 * 確認の応答。
 * 再分配・訂正による本人の増減は、確定の応答だけが返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1meclaimspreview
 */
export interface ClaimPreview {
  items: {
    firstLedgerEntryId: string;
    kind: ClaimKind;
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
 * 指定した連携で照合できる未受領の対象と、評価軸ごとの集計・残高と、確定で送り返す`validationHash`を返す。
 * Accountsから取得した一覧は保存せず、ポイントも変えない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1meclaimspreview
 * @see ../../http/routes/claim-routes.worker.test.ts
 */
export async function previewClaim(
  deps: ClaimPlanningDependencies,
  { userId, accountsLinkId }: { userId: string; accountsLinkId: string },
): Promise<ClaimPreview> {
  const source = await fetchClaimSource(deps, { userId, accountsLinkId });
  const { targets, summaries, accounts, validationHash } = await planClaim(deps, {
    userId,
    recipients: recipientsOfSource(source),
  });
  const names = new Map(
    targets.map((target) => [target.evaluationCriterionId, target.evaluationCriterionName]),
  );
  return {
    items: targets.map((target) => ({
      firstLedgerEntryId: target.id,
      kind: claimKindOf(target.entryType),
      evaluationCriterionId: target.evaluationCriterionId,
      evaluationMonth: target.evaluationMonth,
      currentAmount: formatAmount(target.currentAmount),
    })),
    byEvaluationCriterion: summaries.map(({ evaluationCriterionId, claimAmount, ...counts }) => {
      const balanceBefore =
        accounts.get(accountKeyOf(userId, evaluationCriterionId))?.balance ?? new BigNumber(0);
      return {
        evaluationCriterionId,
        evaluationCriterionName: names.get(evaluationCriterionId)!,
        claimAmount: formatAmount(claimAmount),
        ...counts,
        balanceBefore: formatAmount(balanceBefore),
        balanceAfter: formatAmount(balanceBefore.plus(claimAmount)),
      };
    }),
    validationHash,
  };
}
