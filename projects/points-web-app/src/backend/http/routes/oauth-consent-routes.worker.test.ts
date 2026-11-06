import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  decodeJwt,
  type OAuthTestClient,
  previewOAuthConsent,
  registerOAuthClient,
  requestAuthorization,
  requestTokenWithCode,
  TEST_REDIRECT_URI,
} from "../../test/support/oauth-clients";
import {
  googleLogin,
  signInAsNewUser,
  signInWith,
  switchActiveSession,
} from "../../test/support/oauth-login";
import { APP_ORIGIN, createTestBrowser, type TestBrowser } from "../../test/support/test-browser";
import { updateUserRow } from "../../test/support/user-rows";

afterEach(() => {
  vi.useRealTimers();
});

/**
 * 同意画面の表示前の確認と同じ認可要求のscope。
 */
const REQUESTED_SCOPE = "openid profile offline_access points:read points:edit";

/**
 * 登録したクライアントへの認可を本人が要求し、同意画面へ移された署名付きのクエリを返す。
 */
async function consentQueryOf(
  browser: TestBrowser,
  client: OAuthTestClient,
  scope = REQUESTED_SCOPE,
): Promise<string> {
  const { response } = await requestAuthorization(browser, client, { scope });
  const location = new URL(response.headers.get("location") ?? "", APP_ORIGIN);
  expect(`${location.origin}${location.pathname}`).toBe(`${APP_ORIGIN}/oauth/consent`);
  return location.search.slice(1);
}

/**
 * 本人がログインし、別の利用者が登録したクライアントへの認可で、同意画面へ移された署名付きのクエリを用意する。
 */
async function setUpConsent() {
  const owner = await signInAsNewUser();
  const client = await registerOAuthClient(owner.browser, {
    name: "連携アプリ",
    uri: "https://client.example.com/about",
    description: "落札の支払いに使います。",
  });
  const user = await signInAsNewUser();
  return { owner, client, user, oauthQuery: await consentQueryOf(user.browser, client) };
}

/**
 * 応答のProblem Detailsの状態コードと`code`を読む。
 */
async function problemOf(response: Response) {
  return { status: response.status, code: (await response.json<{ code: string }>()).code };
}

/**
 * 同意画面の表示前の確認のAPIを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1meoauth-consentpreview
 * @see ./oauth-consent-routes.ts
 */
describe("QUERY /api/v1/me/oauth-consent/preview", () => {
  it("署名付きのクエリから、アプリの公開情報・戻り先・要求されたscope・表示名の提供を返す", async () => {
    const { client, user, oauthQuery } = await setUpConsent();

    const response = await previewOAuthConsent(user.browser, oauthQuery);

    expect(response.status).toBe(200);
    expect((await response.json<{ data: unknown }>()).data).toEqual({
      client: {
        clientId: client.clientId,
        name: "連携アプリ",
        uri: "https://client.example.com/about",
        description: "落札の支払いに使います。",
      },
      redirectOrigin: new URL(TEST_REDIRECT_URI).origin,
      scopes: ["openid", "profile", "offline_access", "points:read", "points:edit"],
      providesDisplayName: true,
    });
  });

  it("改変したクエリは、400 OAUTH_QUERY_INVALIDで拒否する", async () => {
    const { user, oauthQuery } = await setUpConsent();
    const tampered = new URLSearchParams(oauthQuery);
    tampered.set("scope", "openid points:admin");

    const response = await previewOAuthConsent(user.browser, tampered.toString());

    expect(await problemOf(response)).toEqual({ status: 400, code: "OAUTH_QUERY_INVALID" });
  });

  it("期限を過ぎたクエリは、400 OAUTH_QUERY_INVALIDで拒否する", async () => {
    const { user, oauthQuery } = await setUpConsent();
    const expiresAt = Number(new URLSearchParams(oauthQuery).get("exp")) * 1000;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(expiresAt + 1000);

    const response = await previewOAuthConsent(user.browser, oauthQuery);

    expect(await problemOf(response)).toEqual({ status: 400, code: "OAUTH_QUERY_INVALID" });
  });

  it("未ログインでは、401 AUTHENTICATION_REQUIREDとCookieのチャレンジで拒否する", async () => {
    const { oauthQuery } = await setUpConsent();

    const response = await previewOAuthConsent(createTestBrowser(), oauthQuery);

    expect(response.headers.get("www-authenticate")).toBe('Cookie realm="Points"');
    expect(await problemOf(response)).toEqual({ status: 401, code: "AUTHENTICATION_REQUIRED" });
  });

  it("退会済みの本人は、403 ACCOUNT_CLOSEDで拒否する", async () => {
    const { user, oauthQuery } = await setUpConsent();
    await updateUserRow(user.userId, { pointsStatus: "CLOSED" });

    const response = await previewOAuthConsent(user.browser, oauthQuery);

    expect(await problemOf(response)).toEqual({ status: 403, code: "ACCOUNT_CLOSED" });
  });

  it("停止中のクライアントは、404 RESOURCE_NOT_FOUNDで拒否する", async () => {
    const { owner, client, user, oauthQuery } = await setUpConsent();
    const disabled = await owner.browser.fetch(`/api/v1/oauth-clients/${client.clientId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "INACTIVE" }),
    });
    expect(disabled.status).toBe(200);

    const response = await previewOAuthConsent(user.browser, oauthQuery);

    expect(await problemOf(response)).toEqual({ status: 404, code: "RESOURCE_NOT_FOUND" });
  });

  it("openidだけを要求したときは、表示名を提供しない", async () => {
    const { client, user } = await setUpConsent();
    const oauthQuery = await consentQueryOf(user.browser, client, "openid");

    const response = await previewOAuthConsent(user.browser, oauthQuery);

    expect((await response.json<{ data: unknown }>()).data).toMatchObject({
      scopes: ["openid"],
      providesDisplayName: false,
    });
  });
});

/**
 * 未ログインの認可要求が、ログイン画面でのログインの後に同意画面と認可へ戻ることを確かめる。
 * ログイン画面の標準のクライアントは、ログインの開始の要求に画面の署名付きのクエリを付ける。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#同意と連携の開始
 */
describe("ログイン画面からの認可の再開", () => {
  it("未ログインの認可要求はログイン画面へ移り、ログインすると同意画面へ戻って、同意すると認可コードを発行する", async () => {
    const owner = await signInAsNewUser();
    const client = await registerOAuthClient(owner.browser);
    const browser = createTestBrowser();

    const { response } = await requestAuthorization(browser, client, { scope: REQUESTED_SCOPE });
    const loginPage = new URL(response.headers.get("location") ?? "", APP_ORIGIN);
    const callback = await signInWith(browser, googleLogin(), {
      oauthQuery: loginPage.search.slice(1),
    });
    const consentPage = new URL(callback.headers.get("location") ?? "", APP_ORIGIN);
    const preview = await previewOAuthConsent(browser, consentPage.search.slice(1));
    const consent = await browser.postJson("/api/auth/oauth2/consent", {
      accept: true,
      oauth_query: consentPage.search.slice(1),
    });

    expect(response.status).toBe(302);
    expect(loginPage.pathname).toBe("/login");
    expect(loginPage.searchParams.get("sig")).not.toBeNull();
    expect(callback.status).toBe(302);
    expect(consentPage.pathname).toBe("/oauth/consent");
    expect(preview.status).toBe(200);
    const redirect = new URL((await consent.json<{ url: string }>()).url);
    expect(`${redirect.origin}${redirect.pathname}`).toBe(TEST_REDIRECT_URI);
    expect(redirect.searchParams.get("code")).not.toBeNull();
  });

  it("ログイン済みの本人は、ログイン画面の標準の再開で同意画面へ戻る", async () => {
    const owner = await signInAsNewUser();
    const client = await registerOAuthClient(owner.browser);
    const browser = createTestBrowser();
    const { response } = await requestAuthorization(browser, client, { scope: REQUESTED_SCOPE });
    const loginPage = new URL(response.headers.get("location") ?? "", APP_ORIGIN);
    await signInWith(browser, googleLogin());

    const resumed = await browser.postJson("/api/auth/oauth2/continue", {
      selected: true,
      oauth_query: loginPage.search.slice(1),
    });

    const { url } = await resumed.json<{ url: string }>();
    expect(new URL(url, APP_ORIGIN).pathname).toBe("/oauth/consent");
  });

  it("アカウントの選択を求める認可要求はログイン画面へ移り、選んだアカウントへ切り替えて再開すると、そのアカウントに認可コードを発行する", async () => {
    const owner = await signInAsNewUser();
    const client = await registerOAuthClient(owner.browser);
    const { browser, userId: selectedUserId } = await signInAsNewUser();
    await signInWith(browser, googleLogin());

    const { response, ...authorization } = await requestAuthorization(browser, client, {
      scope: REQUESTED_SCOPE,
      prompt: "select_account",
    });
    const loginPage = new URL(response.headers.get("location") ?? "", APP_ORIGIN);
    await switchActiveSession(browser, selectedUserId);
    const resumed = await browser.postJson("/api/auth/oauth2/continue", {
      selected: true,
      oauth_query: loginPage.search.slice(1),
    });
    const consentPage = new URL((await resumed.json<{ url: string }>()).url, APP_ORIGIN);
    const consent = await browser.postJson("/api/auth/oauth2/consent", {
      accept: true,
      oauth_query: consentPage.search.slice(1),
    });
    const callback = new URL((await consent.json<{ url: string }>()).url);
    const exchange = await requestTokenWithCode(client, { callback, ...authorization });

    expect(loginPage.pathname).toBe("/login");
    expect(loginPage.searchParams.get("prompt")).toBe("select_account");
    expect(consentPage.pathname).toBe("/oauth/consent");
    const { access_token: accessToken } = await exchange.json<{ access_token: string }>();
    expect(decodeJwt(accessToken).payload.sub).toBe(selectedUserId);
  });

  it("同意画面で拒否すると、access_deniedでアプリへ戻し、同意を保存しない", async () => {
    const { client, user, oauthQuery } = await setUpConsent();

    const denied = await user.browser.postJson("/api/auth/oauth2/consent", {
      accept: false,
      oauth_query: oauthQuery,
    });

    const redirect = new URL((await denied.json<{ url: string }>()).url);
    expect(redirect.searchParams.get("error")).toBe("access_denied");
    // 同意がないため、もう一度の認可要求も同意画面へ移る。
    await consentQueryOf(user.browser, client);
  });
});
