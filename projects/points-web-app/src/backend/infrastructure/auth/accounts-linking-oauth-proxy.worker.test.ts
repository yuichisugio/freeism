import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { insertActiveConnection } from "../../test/support/accounts-connections";
import {
  ACCOUNTS_LINK_CALLBACK_URL,
  findAccountsLinks,
  startAccountsLinkUrl,
} from "../../test/support/accounts-linking";
import { createFakeAccounts, type FakeAccounts } from "../../test/support/fake-accounts";
import { findLoginOwnerId, googleLogin, signInWith } from "../../test/support/oauth-login";
import { APP_ORIGIN, createTestBrowser, type TestBrowser } from "../../test/support/test-browser";
import { createAuth } from "./auth";

/**
 * Accountsへ登録したcallbackを受ける、stagingのorigin。
 */
const STAGING_ORIGIN = "https://staging.points.freeism.app";

/**
 * stagingのBetter Auth。
 * 自身のcallbackで受けた認証応答を検証し、開始したPRプレビューへ本人情報を暗号化して戻す。
 */
const staging = createAuth({
  ...env,
  APP_ENV: "staging",
  APP_ORIGIN: STAGING_ORIGIN,
  OAUTH_PROXY_PRODUCTION_URL: STAGING_ORIGIN,
});

/**
 * テストの`APP_ORIGIN`で動くPRプレビューのBetter Auth。
 * 連携を始め、stagingから戻った本人情報で連携を保存する。
 */
const preview = createAuth({ ...env, OAUTH_PROXY_PRODUCTION_URL: STAGING_ORIGIN });

let fake: FakeAccounts;
let connectionId: string;

beforeEach(async () => {
  fake = createFakeAccounts(`https://${crypto.randomUUID()}.accounts.example.com`);
  connectionId = await insertActiveConnection(fake);
});

/**
 * stagingとPRプレビューを行き来するブラウザで、Googleでログインする。
 * stagingのoriginへの要求はstagingへ、連携の開始とAccountsのcallbackはPRプレビューへ、ほかはテスト用の入口へ送る。
 */
async function signInOnPreview(): Promise<{ browser: TestBrowser; userId: string }> {
  const browser = createTestBrowser({
    fetch: (request) => {
      const { origin, pathname } = new URL(request.url);
      if (origin === STAGING_ORIGIN) return staging.handler(request);
      if (
        pathname === "/api/auth/link-social" ||
        pathname.startsWith("/api/auth/callback/accounts-")
      ) {
        return preview.handler(request);
      }
      return exports.default.fetch(request);
    },
  });
  const login = googleLogin();
  await signInWith(browser, login);
  return { browser, userId: await findLoginOwnerId(login) };
}

/**
 * PRプレビューで始めた連携を、OAuth Proxyを経由して完了する流れを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#accounts認証apiの処理
 */
describe("OAuth Proxyを経由したAccounts連携", () => {
  it("stagingのcallbackで認証応答を検証し、PRプレビューで開始した本人へ連携を保存する", async () => {
    const { browser, userId } = await signInOnPreview();
    const sub = `ausr_${crypto.randomUUID()}`;
    const authorizationUrl = await startAccountsLinkUrl(browser, connectionId);
    expect(new URL(authorizationUrl).searchParams.get("redirect_uri")).toBe(
      `${STAGING_ORIGIN}/api/auth/callback/accounts-${connectionId}`,
    );

    const atStaging = await browser.fetch(fake.authorize(authorizationUrl, { sub }));
    const previewCallback = new URL(atStaging.headers.get("location") ?? "");
    const completed = await browser.fetch(previewCallback.toString());

    expect(previewCallback.origin).toBe(APP_ORIGIN);
    expect(previewCallback.pathname).toBe(
      `/api/auth/callback/accounts-${connectionId}/oauth-proxy`,
    );
    expect(completed.status).toBe(302);
    expect(completed.headers.get("location")).toBe(ACCOUNTS_LINK_CALLBACK_URL);
    expect(await findAccountsLinks(userId)).toEqual([expect.objectContaining({ accountId: sub })]);
  });

  it("ID Tokenのnonceが違えば、stagingで止めてPRプレビューへ本人情報を渡さない", async () => {
    const { browser, userId } = await signInOnPreview();
    const authorizationUrl = await startAccountsLinkUrl(browser, connectionId);

    const atStaging = await browser.fetch(
      fake.authorize(authorizationUrl, {
        sub: `ausr_${crypto.randomUUID()}`,
        idToken: { nonce: "other-nonce" },
      }),
    );

    const location = new URL(atStaging.headers.get("location") ?? "", APP_ORIGIN);
    expect(location.pathname).toBe("/settings/connections");
    expect(location.searchParams.get("error")).toBe("unable_to_get_user_info");
    expect(await findAccountsLinks(userId)).toEqual([]);
  });

  it("stagingを通った後に接続先を取り下げると、PRプレビューで連携を保存しない", async () => {
    const { browser, userId } = await signInOnPreview();
    const authorizationUrl = await startAccountsLinkUrl(browser, connectionId);
    const atStaging = await browser.fetch(
      fake.authorize(authorizationUrl, { sub: `ausr_${crypto.randomUUID()}` }),
    );
    await env.DB.prepare(
      `UPDATE accounts_connection SET status = 'WITHDRAWN',
         signing_private_key_ciphertext = NULL, dpop_private_key_ciphertext = NULL WHERE id = ?`,
    )
      .bind(connectionId)
      .run();

    const completed = await browser.fetch(atStaging.headers.get("location") ?? "");

    const location = new URL(completed.headers.get("location") ?? "", APP_ORIGIN);
    expect(location.searchParams.get("error")).toBe("unable_to_link_account");
    expect(await findAccountsLinks(userId)).toEqual([]);
  });
});
