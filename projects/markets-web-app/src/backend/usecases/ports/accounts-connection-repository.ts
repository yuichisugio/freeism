import type { VerifiedAccount } from "./accounts-gateway.ts";

/** 本人が連携したAccountsユーザー。 */
export interface AccountsConnection {
  accountsConnectionId: string;
  accountsUserId: string;
  /** 取得済みの外部アカウント。未取得なら`null`、取得して0件なら空とする。 */
  verifiedAccounts: VerifiedAccount[] | null;
}

/** Accounts連携の保存先。 */
export interface AccountsConnectionRepository {
  /** 本人の連携を、連携した順に返す。 */
  listByUser(userId: string): Promise<AccountsConnection[]>;
  /** 本人の連携を返す。ほかの人の連携と、存在しない連携では`undefined`を返す。 */
  findByUser(userId: string, accountsConnectionId: string): Promise<AccountsConnection | undefined>;
  /**
   * 保存済みの外部アカウントを置き換え、置き換えた後の連携を返す。
   * 連携が解除されていれば、何も保存せずに`undefined`を返す。
   */
  replaceVerifiedAccounts(
    accountsConnectionId: string,
    verifiedAccounts: VerifiedAccount[],
  ): Promise<AccountsConnection | undefined>;
}
