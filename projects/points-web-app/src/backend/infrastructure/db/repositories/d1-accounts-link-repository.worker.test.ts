import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vite-plus/test";

import type { ExternalAccount } from "../../../domain/accounts-links/external-account";
import { insertAccountsLink } from "../../../test/support/accounts-connections";
import { insertUser } from "../../../test/support/user-rows";
import { D1AccountsLinkRepository } from "./d1-accounts-link-repository";

const repository = new D1AccountsLinkRepository(drizzle(env.DB));

/**
 * 保存する外部アカウント一覧の例。
 */
const EXTERNAL_ACCOUNTS: ExternalAccount[] = [
  {
    service: "github",
    displayName: "Alice",
    identifiers: [{ type: "url", url: "https://github.com/alice" }],
    linkedAt: null,
    verificationStatus: "unverified",
    verifications: [],
  },
];

/**
 * Googleのログイン用の標準Accountの行をD1へ入れ、そのIDを返す。
 */
async function insertGoogleAccount(userId: string): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO account (id, account_id, provider_id, user_id, created_at, updated_at)
    VALUES (?, ?, 'google', ?, 0, 0)`,
  )
    .bind(id, crypto.randomUUID(), userId)
    .run();
  return id;
}

/**
 * 連携行の外部アカウント一覧と取得日時をD1から読む。
 */
function findSavedList(accountId: string) {
  return env.DB.prepare(
    "SELECT external_accounts_json, external_accounts_fetched_at FROM account WHERE id = ?",
  )
    .bind(accountId)
    .first();
}

/**
 * 本人のAccounts連携の読み出しと、外部アカウント一覧の保存を確かめる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#accounts認証apiの処理
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#連携情報の更新と公開
 */
describe("Accounts連携の保存先", () => {
  it("本人のAccounts連携を、接続先IDとAccountsユーザーIDとともに返す", async () => {
    const userId = await insertUser();
    const linkId = await insertAccountsLink({
      userId,
      connectionId: "acon_1",
      accountsUserId: "user-1",
    });

    await expect(repository.findOwned(userId, linkId)).resolves.toEqual({
      id: linkId,
      userId,
      connectionId: "acon_1",
      accountsUserId: "user-1",
    });
  });

  it("他人の連携と、Accounts以外の標準Accountの行は返さない", async () => {
    const userId = await insertUser();
    const othersLinkId = await insertAccountsLink({
      userId: await insertUser(),
      connectionId: "acon_1",
      accountsUserId: "user-2",
    });
    const googleAccountId = await insertGoogleAccount(userId);

    await expect(repository.findOwned(userId, othersLinkId)).resolves.toBeNull();
    await expect(repository.findOwned(userId, googleAccountId)).resolves.toBeNull();
  });

  it("本人の連携行だけに一覧と取得日時を保存し、ほかの行は変えない", async () => {
    const userId = await insertUser();
    const linkId = await insertAccountsLink({
      userId,
      connectionId: "acon_1",
      accountsUserId: "user-3",
    });
    const siblingLinkId = await insertAccountsLink({
      userId,
      connectionId: "acon_1",
      accountsUserId: "user-4",
      externalAccounts: [],
      externalAccountsFetchedAt: 1,
    });
    const googleAccountId = await insertGoogleAccount(userId);

    const saved = await repository.saveExternalAccounts({
      linkId,
      userId,
      externalAccounts: EXTERNAL_ACCOUNTS,
      fetchedAt: 1_000,
    });

    expect(saved).toBe(true);
    expect(await findSavedList(linkId)).toEqual({
      external_accounts_json: JSON.stringify(EXTERNAL_ACCOUNTS),
      external_accounts_fetched_at: 1_000,
    });
    expect(await findSavedList(siblingLinkId)).toEqual({
      external_accounts_json: "[]",
      external_accounts_fetched_at: 1,
    });
    expect(await findSavedList(googleAccountId)).toEqual({
      external_accounts_json: null,
      external_accounts_fetched_at: null,
    });
  });

  it("他人の連携行とAccounts以外の行には保存せず、falseを返す", async () => {
    const userId = await insertUser();
    const othersLinkId = await insertAccountsLink({
      userId: await insertUser(),
      connectionId: "acon_1",
      accountsUserId: "user-5",
    });
    const googleAccountId = await insertGoogleAccount(userId);

    for (const linkId of [othersLinkId, googleAccountId]) {
      await expect(
        repository.saveExternalAccounts({ linkId, userId, externalAccounts: [], fetchedAt: 1 }),
      ).resolves.toBe(false);
      expect(await findSavedList(linkId)).toEqual({
        external_accounts_json: null,
        external_accounts_fetched_at: null,
      });
    }
  });
});
