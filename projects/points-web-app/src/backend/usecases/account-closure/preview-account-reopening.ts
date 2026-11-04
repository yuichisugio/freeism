import { formatAmount } from "../../domain/money/amount";
import type { PointAccountRepository } from "../ports/point-account-repository";

/**
 * 再開の確認の結果。
 * 評価軸ごとに、再開で引き継ぐ残高・累計評価額を持つ。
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
 * 本人が再開で引き継ぐ、評価軸ごとの残高・累計評価額を評価軸ID昇順に返す。
 * 0・負の額と、非公開・停止中の評価軸も含める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会と再開のapi
 * @see ../../http/routes/account-closure-routes.worker.test.ts
 */
export async function previewAccountReopening(
  pointAccounts: PointAccountRepository,
  userId: string,
): Promise<AccountReopeningPreview> {
  const accounts = await pointAccounts.listByUser(userId);
  return {
    points: accounts.map((account) => ({
      evaluationCriterionId: account.evaluationCriterionId,
      name: account.name,
      balance: formatAmount(account.balance),
      evaluationTotal: formatAmount(account.evaluationTotal),
    })),
  };
}
