import { and, asc, eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import { ACCOUNTS_PROVIDER_ID } from "../../../../shared/contracts/auth.ts";
import type {
  AccountsConnection,
  AccountsConnectionRepository,
} from "../../../usecases/ports/accounts-connection-repository.ts";
import type { VerifiedAccount } from "../../../usecases/ports/accounts-gateway.ts";
import { account } from "../schema/auth.ts";

/**
 * D1の`account`から、Accounts連携の行を読み、外部アカウントを保存する。
 * `verifiedAccounts`の列は文字列のため、JSONとの変換をここで行う。
 */
export class D1AccountsConnectionRepository implements AccountsConnectionRepository {
  readonly #db: DrizzleD1Database;

  constructor(db: DrizzleD1Database) {
    this.#db = db;
  }

  async listByUser(userId: string) {
    const rows = await this.#db
      .select()
      .from(account)
      .where(isAccountsConnectionOf(userId))
      .orderBy(asc(account.createdAt), asc(account.id));
    return rows.map(toAccountsConnection);
  }

  async findByUser(userId: string, accountsConnectionId: string) {
    const row = await this.#db
      .select()
      .from(account)
      .where(and(isAccountsConnectionOf(userId), eq(account.id, accountsConnectionId)))
      .get();
    return row && toAccountsConnection(row);
  }

  async replaceVerifiedAccounts(accountsConnectionId: string, verifiedAccounts: VerifiedAccount[]) {
    const [row] = await this.#db
      .update(account)
      .set({ verifiedAccounts: JSON.stringify(verifiedAccounts) })
      .where(eq(account.id, accountsConnectionId))
      .returning();
    return row && toAccountsConnection(row);
  }
}

// --------------------------------------------------

function isAccountsConnectionOf(userId: string) {
  return and(eq(account.userId, userId), eq(account.providerId, ACCOUNTS_PROVIDER_ID));
}

function toAccountsConnection({
  id,
  accountId,
  verifiedAccounts,
}: typeof account.$inferSelect): AccountsConnection {
  return {
    accountsConnectionId: id,
    accountsUserId: accountId,
    verifiedAccounts: verifiedAccounts === null ? null : JSON.parse(verifiedAccounts),
  };
}
