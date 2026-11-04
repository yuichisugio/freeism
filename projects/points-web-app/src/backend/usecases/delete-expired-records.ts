import type { AuthVerificationRepository } from "./ports/auth-verification-repository";
import type { IdempotencyResultRepository } from "./ports/idempotency-result-repository";

/**
 * 日次Cronで、期限切れの冪等性の結果と認証の検証情報を、それぞれ有効期限の古い順に上限件数まで消す。
 * 上限を超えた残りは、次回の日次実行で消す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 * @see ./delete-expired-records.worker.test.ts
 */
export async function deleteExpiredRecords(
  repositories: {
    idempotencyResults: IdempotencyResultRepository;
    authVerifications: AuthVerificationRepository;
  },
  { now, limit }: { now: number; limit: number },
): Promise<void> {
  await repositories.idempotencyResults.deleteExpired(now, limit);
  await repositories.authVerifications.deleteExpired(now, limit);
}
