import type { EvaluationCriterionStatus } from "../../domain/evaluation-criteria/evaluation-criterion";
import { formatAmount } from "../../domain/money/amount";
import type { PointAccountRepository } from "../ports/point-account-repository";

/**
 * 本人の残高一覧の1件。
 * 残高は全桁を保持した符号付きの実残高とする。
 */
export interface PointBalanceView {
  evaluationCriterionId: string;
  name: string;
  status: EvaluationCriterionStatus;
  minimumUnit: string;
  balance: string;
}

/**
 * 本人の全口座の残高を、評価軸の情報とともに評価軸ID昇順に返す。
 * 公開設定によらず、0・負の額と非公開・停止中の評価軸も含め、ページに分けない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#本人の残高一覧api
 * @see ../../http/routes/point-account-routes.worker.test.ts
 */
export async function listPointBalances(
  pointAccounts: PointAccountRepository,
  userId: string,
): Promise<PointBalanceView[]> {
  const accounts = await pointAccounts.listByUser(userId);
  return accounts.map((account) => ({
    evaluationCriterionId: account.evaluationCriterionId,
    name: account.name,
    status: account.status,
    minimumUnit: formatAmount(account.minimumUnit),
    balance: formatAmount(account.balance),
  }));
}
