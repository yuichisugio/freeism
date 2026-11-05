import type { AuthVerificationRepository } from "./ports/auth-verification-repository";
import type { D1CallBudget } from "./ports/d1-call-budget";
import type { IdempotencyResultRepository } from "./ports/idempotency-result-repository";

/**
 * 日次Cronで、期限切れの冪等性の結果・認証の検証情報・client assertionの再送防止の記録・セッションを、それぞれ有効期限の古い順に上限件数まで消す。
 * 認証の3つの表は、それぞれ少なくとも1回消し、上限件数を消し切った間は予算が残る限り上限件数ずつ繰り返し消す。
 * 期限切れのセッションを消すと、そのセッションで認可したRefresh Tokenで更新したTokenが、UserInfoで使えるようになる。
 * 残りは、次回の日次実行で消す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 * @see ./delete-expired-records.worker.test.ts
 */
export async function deleteExpiredRecords(
  repositories: {
    idempotencyResults: IdempotencyResultRepository;
    authVerifications: AuthVerificationRepository;
  },
  { now, limit, budget }: { now: number; limit: number; budget: D1CallBudget },
): Promise<void> {
  const { idempotencyResults, authVerifications } = repositories;
  await idempotencyResults.deleteExpired(now, limit);
  await repeatWhileFull(() => authVerifications.deleteExpired(now, limit), limit, budget);
  await repeatWhileFull(
    () => authVerifications.deleteExpiredClientAssertions(now, limit),
    limit,
    budget,
  );
  await repeatWhileFull(() => authVerifications.deleteExpiredSessions(now, limit), limit, budget);
}

// --------------------------------------------------

/**
 * 1回の削除で上限件数を消し切った間は、予算が残る限り削除を繰り返す。
 */
async function repeatWhileFull(
  deleteOnce: () => Promise<number>,
  limit: number,
  budget: D1CallBudget,
): Promise<void> {
  while ((await deleteOnce()) === limit && budget.remainingCalls() > 0);
}
