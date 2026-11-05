import { env } from "cloudflare:workers";

import { providerIdOf } from "../../domain/accounts-connections/accounts-connection";
import type { FakeAccounts, FakeAuthorization } from "./fake-accounts";
import type { TestBrowser } from "./test-browser";

/**
 * 連携の成功後に戻る、設定画面のURL。
 */
export const ACCOUNTS_LINK_CALLBACK_URL = "/settings/connections?accountsLinkResult=LINKED";

/**
 * 連携の失敗時に、`error`を付けて戻る設定画面のURL。
 */
export const ACCOUNTS_LINK_ERROR_URL = "/settings/connections";

/**
 * Accounts連携の標準Accountの行。
 */
export interface AccountsLinkRow {
  id: string;
  accountId: string;
  providerId: string;
  userId: string;
  createdAt: number;
}

/**
 * 画面と同じく標準の`linkSocial`で、接続先との連携を始める。
 */
export function startAccountsLink(browser: TestBrowser, connectionId: string): Promise<Response> {
  return browser.postJson("/api/auth/link-social", {
    provider: providerIdOf(connectionId),
    callbackURL: ACCOUNTS_LINK_CALLBACK_URL,
    errorCallbackURL: ACCOUNTS_LINK_ERROR_URL,
  });
}

/**
 * 連携を始めて、Accountsの認可画面のURLを返す。
 * 開始に失敗したら例外にする。
 */
export async function startAccountsLinkUrl(
  browser: TestBrowser,
  connectionId: string,
): Promise<string> {
  const start = await startAccountsLink(browser, connectionId);
  if (!start.ok) throw new Error(`連携を開始できませんでした: ${start.status}`);
  const { url } = await start.json<{ url: string }>();
  return url;
}

/**
 * ログイン中の本人がAccountsとの連携を始め、Accountsで操作してPointsのcallbackへ戻った応答を返す。
 */
export async function linkAccountsWith(
  browser: TestBrowser,
  fake: FakeAccounts,
  connectionId: string,
  authorization: FakeAuthorization,
): Promise<Response> {
  const authorizationUrl = await startAccountsLinkUrl(browser, connectionId);
  return browser.fetch(fake.authorize(authorizationUrl, authorization));
}

/**
 * 本人のAccounts連携の行を、作成順に返す。
 */
export async function findAccountsLinks(userId: string): Promise<AccountsLinkRow[]> {
  const { results } = await env.DB.prepare(
    `SELECT id, account_id AS accountId, provider_id AS providerId, user_id AS userId,
       created_at AS createdAt
     FROM account WHERE user_id = ? AND provider_id LIKE 'accounts-%'
     ORDER BY created_at, id`,
  )
    .bind(userId)
    .all<AccountsLinkRow>();
  return results;
}
