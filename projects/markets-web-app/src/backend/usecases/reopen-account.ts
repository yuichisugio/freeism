import type { AccountStatusRepository } from "./ports/account-status-repository.ts";

/**
 * 退会した本人を再開する。
 * すでに利用中なら、何も変えずに同じ結果を返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#退会と再開
 */
export async function reopenAccount(
  { accountStatuses }: { accountStatuses: AccountStatusRepository },
  userId: string,
) {
  await accountStatuses.reopen(userId);
  return { userId, profileStatus: "ACTIVE" as const };
}
