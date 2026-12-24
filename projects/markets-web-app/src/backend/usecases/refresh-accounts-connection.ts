import type {
  AccountsConnection,
  AccountsConnectionRepository,
} from "./ports/accounts-connection-repository.ts";
import type { AccountsGateway } from "./ports/accounts-gateway.ts";
import { UseCaseError } from "./use-case-error.ts";

/**
 * 本人のAccounts連携の外部アカウントを取得し直し、保存済みのものを置き換える。
 * 取得できなければ、保存済みのものを残す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#accountsとの連携と取得
 */
export async function refreshAccountsConnection(
  {
    accountsConnections,
    accountsGateway,
  }: { accountsConnections: AccountsConnectionRepository; accountsGateway: AccountsGateway },
  { userId, accountsConnectionId }: { userId: string; accountsConnectionId: string },
): Promise<AccountsConnection> {
  const connection = await accountsConnections.findByUser(userId, accountsConnectionId);
  if (!connection) throw new UseCaseError("RESOURCE_NOT_FOUND");
  const result = await accountsGateway.listVerifiedAccounts(connection.accountsUserId);
  if (result.outcome === "UNAVAILABLE") {
    const { retryAfter, cause } = result;
    throw new UseCaseError("DEPENDENCY_UNAVAILABLE", { retryAfter }, { cause });
  }
  const refreshed = await accountsConnections.replaceVerifiedAccounts(
    accountsConnectionId,
    result.verifiedAccounts,
  );
  // 取得の間に、本人が連携を解除した。
  if (!refreshed) throw new UseCaseError("RESOURCE_NOT_FOUND");
  return refreshed;
}
