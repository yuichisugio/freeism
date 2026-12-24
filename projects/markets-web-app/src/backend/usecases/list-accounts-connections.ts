import type {
  AccountsConnection,
  AccountsConnectionRepository,
} from "./ports/accounts-connection-repository.ts";

/**
 * 本人のAccounts連携を、保存済みの外部アカウントを付けて返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#accounts連携の画面とapi
 */
export function listAccountsConnections(
  { accountsConnections }: { accountsConnections: AccountsConnectionRepository },
  { userId }: { userId: string },
): Promise<AccountsConnection[]> {
  return accountsConnections.listByUser(userId);
}
