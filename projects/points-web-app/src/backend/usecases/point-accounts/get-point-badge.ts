import { formatAmountForDisplay } from "../../../shared/utils/amount-display";
import { formatAmount } from "../../domain/money/amount";
import { isAmountPublic, type PointAmountMetric } from "../../domain/points/point-account";
import { canViewProfile } from "../../domain/users/points-user";
import type { PointAccountRepository } from "../ports/point-account-repository";
import type { UserRepository } from "../ports/user-repository";
import { UsecaseError } from "../usecase-error";

/**
 * Shields.ioのエンドポイント形式のバッジ。
 * @see https://shields.io/badges/endpoint-badge
 */
export interface PointBadge {
  schemaVersion: 1;
  label: string;
  message: string;
}

/**
 * バッジの`label`で評価軸名に続ける、英語の指標名。
 */
const METRIC_LABELS = {
  BALANCE: "balance",
  EVALUATION_TOTAL: "evaluation total",
} as const satisfies Record<PointAmountMetric, string>;

/**
 * 公開された金額のバッジを返す。
 * 利用中で、プロフィール全体・ポイント一覧・評価軸・指定した金額がすべて公開の場合だけ返し、別の金額へ切り替えない。
 * それ以外と、利用者・口座がない場合は`RESOURCE_NOT_FOUND`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#get-apiv1usersuseridpointsevaluationcriterionidbadge
 * @see ../../http/routes/point-account-routes.worker.test.ts
 */
export async function getPointBadge(
  { users, pointAccounts }: { users: UserRepository; pointAccounts: PointAccountRepository },
  {
    userId,
    evaluationCriterionId,
    metric,
  }: { userId: string; evaluationCriterionId: string; metric: PointAmountMetric },
): Promise<PointBadge> {
  const user = await users.findPointsUser(userId);
  if (user === null || !canViewProfile(user, null) || !user.isPointListPublic) {
    throw new UsecaseError("RESOURCE_NOT_FOUND");
  }
  const account = await pointAccounts.find(userId, evaluationCriterionId);
  if (account === null || !isAmountPublic(account, metric)) {
    throw new UsecaseError("RESOURCE_NOT_FOUND");
  }
  const amount = metric === "BALANCE" ? account.balance : account.evaluationTotal;
  return {
    schemaVersion: 1,
    label: `${account.name} ${METRIC_LABELS[metric]}`,
    message: formatAmountForDisplay(formatAmount(amount)),
  };
}
