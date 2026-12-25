import type { AccountStatusRepository } from "./ports/account-status-repository.ts";
import { UseCaseError } from "./use-case-error.ts";

/**
 * 本人の退会を確定する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#退会と再開
 */
export async function closeAccount(
  { accountStatuses }: { accountStatuses: AccountStatusRepository },
  userId: string,
) {
  const closure = await accountStatuses.close(userId);
  if (closure.outcome === "BLOCKED") {
    throw new UseCaseError("ACCOUNT_CLOSE_BLOCKED", { auctionIds: closure.blockingAuctionIds });
  }
  if (closure.outcome === "ALREADY_CLOSED") throw new UseCaseError("ACCOUNT_CLOSED");
  return { userId, profileStatus: "CLOSED" as const };
}
