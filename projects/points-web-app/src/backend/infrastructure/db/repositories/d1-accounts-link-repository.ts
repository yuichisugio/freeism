import { and, eq, like } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import { ACCOUNTS_PROVIDER_ID_PREFIX } from "../../../../shared/contracts/auth";
import { connectionIdOf } from "../../../domain/accounts-connections/accounts-connection";
import type {
  AccountsLink,
  AccountsLinkRepository,
  ExternalAccountsSnapshot,
} from "../../../usecases/ports/accounts-link-repository";
import { account } from "../schema/auth";

/**
 * D1の標準`account`のうち、Accounts連携の行を保存先とする`AccountsLinkRepository`。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#accounts認証apiの処理
 * @see ./d1-accounts-link-repository.worker.test.ts
 */
export class D1AccountsLinkRepository implements AccountsLinkRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async findOwned(userId: string, linkId: string): Promise<AccountsLink | null> {
    const row = await this.db
      .select({ id: account.id, providerId: account.providerId, accountsUserId: account.accountId })
      .from(account)
      .where(ownedAccountsLink(userId, linkId))
      .get();
    if (row === undefined) return null;
    return {
      id: row.id,
      userId,
      connectionId: connectionIdOf(row.providerId),
      accountsUserId: row.accountsUserId,
    };
  }

  async saveExternalAccounts({
    linkId,
    userId,
    externalAccounts,
    fetchedAt,
  }: ExternalAccountsSnapshot): Promise<boolean> {
    const result = await this.db
      .update(account)
      .set({
        externalAccountsJson: externalAccounts,
        externalAccountsFetchedAt: new Date(fetchedAt),
      })
      .where(ownedAccountsLink(userId, linkId));
    return result.meta.changes > 0;
  }
}

// --------------------------------------------------

/**
 * 本人のAccounts連携の行に絞る条件を作る。
 */
function ownedAccountsLink(userId: string, linkId: string) {
  return and(
    eq(account.id, linkId),
    eq(account.userId, userId),
    like(account.providerId, `${ACCOUNTS_PROVIDER_ID_PREFIX}%`),
  );
}
