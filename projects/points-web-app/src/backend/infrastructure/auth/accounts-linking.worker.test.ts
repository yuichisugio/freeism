import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { providerIdOf, redirectUriOf } from "../../domain/accounts-connections/accounts-connection";
import {
  ACCOUNTS_LINK_CALLBACK_URL,
  ACCOUNTS_LINK_ERROR_URL,
  findAccountsLinks,
  linkAccountsWith,
  startAccountsLink,
  startAccountsLinkUrl,
} from "../../test/support/accounts-linking";
import {
  insertAccountsLink,
  insertActiveConnection,
  testClientIdOf,
} from "../../test/support/accounts-connections";
import { createFakeAccounts, type FakeAccounts } from "../../test/support/fake-accounts";
import {
  findLoginOwnerId,
  googleLogin,
  signInAsNewUser,
  signInWith,
  switchActiveSession,
} from "../../test/support/oauth-login";
import { APP_ORIGIN, createTestBrowser, type TestBrowser } from "../../test/support/test-browser";
import { updateUserRow } from "../../test/support/user-rows";

let fake: FakeAccounts;
let connectionId: string;

beforeEach(async () => {
  fake = createFakeAccounts(`https://${crypto.randomUUID()}.accounts.example.com`);
  connectionId = await insertActiveConnection(fake);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * 新しいAccountsユーザーの`sub`を作る。
 */
function newSub(): string {
  return `ausr_${crypto.randomUUID()}`;
}

/**
 * 設定画面へ`error`を付けて戻ったときの、その値を返す。
 */
function errorOf(response: Response): string | null {
  const location = response.headers.get("location") ?? "";
  return new URL(location, APP_ORIGIN).searchParams.get("error");
}

/**
 * 接続先の状態を、管理画面の手順を通さずに変える。
 * 登録待ちではClient IDを、取り下げでは秘密鍵の暗号文を消す。
 */
async function setConnectionStatus(status: "PENDING_CLIENT_REGISTRATION" | "WITHDRAWN") {
  const sql =
    status === "WITHDRAWN"
      ? `UPDATE accounts_connection SET status = 'WITHDRAWN',
           signing_private_key_ciphertext = NULL, dpop_private_key_ciphertext = NULL WHERE id = ?`
      : "UPDATE accounts_connection SET status = 'PENDING_CLIENT_REGISTRATION', client_id = NULL WHERE id = ?";
  await env.DB.prepare(sql).bind(connectionId).run();
}

/**
 * Accounts連携の標準Accountの行の、トークン・期限・取得済み一覧の列を返す。
 */
async function storedColumnsOf(userId: string) {
  return env.DB.prepare(
    `SELECT access_token, refresh_token, id_token, access_token_expires_at, refresh_token_expires_at,
       password, external_accounts_json, external_accounts_fetched_at
     FROM account WHERE user_id = ? AND provider_id = ?`,
  )
    .bind(userId, providerIdOf(connectionId))
    .first();
}

/**
 * 監査の記録のうち、Accounts連携・解除のものを返す。
 */
function accountsLinkAudits(output: { mock: { calls: Record<string, unknown>[][] } }) {
  return output.mock.calls
    .flat()
    .filter(
      (log) =>
        log?.event === "AUDIT" &&
        (log.operation === "linkAccountsUser" || log.operation === "unlinkAccountsUser"),
    );
}

/**
 * 本人がAccountsユーザーを連携・再連携・解除する流れを、偽のAccountsで確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#連携再連携の操作
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#accounts認証apiの処理
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#連携解除
 */
describe("Accounts連携", () => {
  // --------------------------------------------------
  // 連携の開始
  // --------------------------------------------------

  describe("連携の開始", () => {
    it("Accountsの認可画面へ、openid・同意の表示・PKCE S256・nonce・state・登録済みのcallbackを付けて案内する", async () => {
      const { browser } = await signInAsNewUser();

      const response = await startAccountsLink(browser, connectionId);

      expect(response.status).toBe(200);
      const { url } = await response.json<{ url: string }>();
      const authorization = new URL(url);
      expect(`${authorization.origin}${authorization.pathname}`).toBe(fake.authorizationEndpoint);
      expect(Object.fromEntries(authorization.searchParams)).toEqual({
        response_type: "code",
        client_id: testClientIdOf(connectionId),
        redirect_uri: redirectUriOf(APP_ORIGIN, connectionId),
        scope: "openid",
        prompt: "consent",
        state: expect.any(String),
        nonce: expect.any(String),
        code_challenge: expect.any(String),
        code_challenge_method: "S256",
      });
    });

    it.each([
      ["登録待ち", "PENDING_CLIENT_REGISTRATION"],
      ["取り下げ済み", "WITHDRAWN"],
    ] as const)("%sの接続先は、404 PROVIDER_NOT_FOUNDで開始しない", async (_, status) => {
      const { browser } = await signInAsNewUser();
      await setConnectionStatus(status);

      const response = await startAccountsLink(browser, connectionId);

      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ code: "PROVIDER_NOT_FOUND" });
      expect(fake.authorizationRequests).toEqual([]);
    });

    it("退会済みの本人は、403 ACCOUNT_CLOSEDで開始しない", async () => {
      const { browser, userId } = await signInAsNewUser();
      await updateUserRow(userId, { pointsStatus: "CLOSED" });

      const response = await startAccountsLink(browser, connectionId);

      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ code: "ACCOUNT_CLOSED" });
    });

    it("Accountsの認証元では、ログインを始められない", async () => {
      const browser = createTestBrowser();

      const response = await browser.postJson("/api/auth/sign-in/social", {
        provider: providerIdOf(connectionId),
        callbackURL: "/",
      });

      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ code: "PROVIDER_NOT_FOUND" });
    });
  });

  // --------------------------------------------------
  // 連携の保存
  // --------------------------------------------------

  describe("連携の保存", () => {
    it("検証したsubで開始した本人へ連携を保存し、トークンと取得済み一覧を持たずに設定画面へ戻る", async () => {
      const { browser, userId } = await signInAsNewUser();
      const sub = newSub();
      const auditOutput = vi.spyOn(console, "info").mockImplementation(() => {});

      const response = await linkAccountsWith(browser, fake, connectionId, { sub });

      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe(ACCOUNTS_LINK_CALLBACK_URL);
      expect(await findAccountsLinks(userId)).toEqual([
        expect.objectContaining({ accountId: sub, providerId: providerIdOf(connectionId), userId }),
      ]);
      expect(await storedColumnsOf(userId)).toEqual({
        access_token: null,
        refresh_token: null,
        id_token: null,
        access_token_expires_at: null,
        refresh_token_expires_at: null,
        password: null,
        external_accounts_json: null,
        external_accounts_fetched_at: null,
      });
      expect(accountsLinkAudits(auditOutput)).toEqual([
        {
          app: "points",
          level: "info",
          event: "AUDIT",
          environment: "local",
          operation: "linkAccountsUser",
          outcome: "SUCCESS",
          code: "OK",
          resourceType: "ACCOUNTS_LINK",
          requestId: expect.any(String),
          timestamp: expect.any(String),
        },
      ]);
    });

    it("token endpointがDPoPのnonceを求めたら、そのnonceで1回だけ送り直して連携する", async () => {
      const { browser, userId } = await signInAsNewUser();
      fake.requireDpopNonce("token-endpoint-nonce");
      const sub = newSub();

      const response = await linkAccountsWith(browser, fake, connectionId, { sub });

      expect(response.headers.get("location")).toBe(ACCOUNTS_LINK_CALLBACK_URL);
      expect(fake.tokenRequestCount).toBe(2);
      expect(await findAccountsLinks(userId)).toEqual([
        expect.objectContaining({ accountId: sub }),
      ]);
    });

    it("同じAccountsユーザーで再連携すると、連携ID・初回日時・取得済み一覧を保って更新する", async () => {
      const { browser, userId } = await signInAsNewUser();
      const sub = newSub();
      const linkId = await insertAccountsLink({
        userId,
        connectionId,
        accountsUserId: sub,
        createdAt: 1_000,
        externalAccounts: [],
        externalAccountsFetchedAt: 2_000,
      });
      const auditOutput = vi.spyOn(console, "info").mockImplementation(() => {});

      const response = await linkAccountsWith(browser, fake, connectionId, { sub });

      expect(response.headers.get("location")).toBe(ACCOUNTS_LINK_CALLBACK_URL);
      expect(await findAccountsLinks(userId)).toEqual([
        expect.objectContaining({ id: linkId, accountId: sub, createdAt: 1_000 }),
      ]);
      expect(await storedColumnsOf(userId)).toMatchObject({
        external_accounts_json: "[]",
        external_accounts_fetched_at: 2_000,
      });
      expect(accountsLinkAudits(auditOutput)).toEqual([
        expect.objectContaining({
          operation: "linkAccountsUser",
          outcome: "SUCCESS",
          code: "OK",
        }),
      ]);
    });

    it("再連携で別のAccountsユーザーを選ぶと、既存の連携を保って新しい連携を足す", async () => {
      const { browser, userId } = await signInAsNewUser();
      const first = newSub();
      const second = newSub();
      await linkAccountsWith(browser, fake, connectionId, { sub: first });

      const response = await linkAccountsWith(browser, fake, connectionId, { sub: second });

      expect(response.headers.get("location")).toBe(ACCOUNTS_LINK_CALLBACK_URL);
      expect((await findAccountsLinks(userId)).map(({ accountId }) => accountId).sort()).toEqual(
        [first, second].sort(),
      );
    });

    it("別のPoints本人へ連携済みのAccountsユーザーは、連携を拒否して両方の連携を変えない", async () => {
      const owner = await signInAsNewUser();
      const other = await signInAsNewUser();
      const sub = newSub();
      await linkAccountsWith(owner.browser, fake, connectionId, { sub });
      const ownerLinks = await findAccountsLinks(owner.userId);
      const auditOutput = vi.spyOn(console, "info").mockImplementation(() => {});

      const response = await linkAccountsWith(other.browser, fake, connectionId, { sub });

      expect(response.headers.get("location")).toMatch(
        new RegExp(`^${ACCOUNTS_LINK_ERROR_URL}\\?`),
      );
      expect(errorOf(response)).toBe("account_already_linked_to_different_user");
      expect(await findAccountsLinks(owner.userId)).toEqual(ownerLinks);
      expect(await findAccountsLinks(other.userId)).toEqual([]);
      expect(accountsLinkAudits(auditOutput)).toEqual([
        expect.objectContaining({
          operation: "linkAccountsUser",
          outcome: "REJECTED",
          code: "account_already_linked_to_different_user",
        }),
      ]);
    });

    it("連携の途中で同じブラウザの別のアカウントへ切り替えても、開始した本人へ保存する", async () => {
      const browser = createTestBrowser();
      const switched = googleLogin();
      const starter = googleLogin();
      await signInWith(browser, switched);
      await signInWith(browser, starter);
      const authorizationUrl = await startAccountsLinkUrl(browser, connectionId);
      await switchActiveSession(browser, await findLoginOwnerId(switched));
      const sub = newSub();

      const response = await browser.fetch(fake.authorize(authorizationUrl, { sub }));

      expect(response.headers.get("location")).toBe(ACCOUNTS_LINK_CALLBACK_URL);
      expect(await findAccountsLinks(await findLoginOwnerId(starter))).toEqual([
        expect.objectContaining({ accountId: sub }),
      ]);
      expect(await findAccountsLinks(await findLoginOwnerId(switched))).toEqual([]);
    });
  });

  // --------------------------------------------------
  // 連携の拒否
  // --------------------------------------------------

  describe("連携の拒否", () => {
    it("開始後に接続先を取り下げると、oauth_provider_not_foundで連携しない", async () => {
      const { browser, userId } = await signInAsNewUser();
      const authorizationUrl = await startAccountsLinkUrl(browser, connectionId);
      await setConnectionStatus("WITHDRAWN");

      const response = await browser.fetch(fake.authorize(authorizationUrl, { sub: newSub() }));

      expect(errorOf(response)).toBe("oauth_provider_not_found");
      expect(await findAccountsLinks(userId)).toEqual([]);
    });

    it("開始後に退会した本人は、ACCOUNT_CLOSEDで連携しない", async () => {
      const { browser, userId } = await signInAsNewUser();
      const authorizationUrl = await startAccountsLinkUrl(browser, connectionId);
      await updateUserRow(userId, { pointsStatus: "CLOSED" });

      const response = await browser.fetch(fake.authorize(authorizationUrl, { sub: newSub() }));

      expect(errorOf(response)).toBe("ACCOUNT_CLOSED");
      expect(await findAccountsLinks(userId)).toEqual([]);
    });

    it("開始後に退会APIで退会した本人は、セッションの削除によりunable_to_link_accountで連携しない", async () => {
      const { browser, userId } = await signInAsNewUser();
      const authorizationUrl = await startAccountsLinkUrl(browser, connectionId);
      const closure = await browser.fetch("/api/v1/me/closure", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      expect(closure.status).toBe(200);

      const response = await browser.fetch(fake.authorize(authorizationUrl, { sub: newSub() }));

      expect(errorOf(response)).toBe("unable_to_link_account");
      expect(await findAccountsLinks(userId)).toEqual([]);
    });

    it.each([
      ["同意を拒否した", { error: "access_denied" }, "access_denied"],
      [
        "callbackのissが違う",
        { sub: newSub(), callbackIss: "https://evil.example.com" },
        "issuer_mismatch",
      ],
      [
        "ID Tokenのnonceが違う",
        { sub: newSub(), idToken: { nonce: "other-nonce" } },
        "unable_to_get_user_info",
      ],
      ["ID Tokenのaudが違う", { sub: newSub(), idToken: { aud: "other-client" } }, "invalid_code"],
      [
        "ID Tokenの署名が違う",
        { sub: newSub(), idToken: { unknownKey: true } },
        "unable_to_get_user_info",
      ],
    ] as const)("%sときは、%sで連携しない", async (_, authorization, error) => {
      const { browser, userId } = await signInAsNewUser();

      const response = await linkAccountsWith(browser, fake, connectionId, authorization);

      expect(errorOf(response)).toBe(error);
      expect(await findAccountsLinks(userId)).toEqual([]);
    });

    it("同じcallbackのURLをもう一度開くと、stateのエラーで連携も成功の監査も増やさない", async () => {
      const { browser, userId } = await signInAsNewUser();
      const authorizationUrl = await startAccountsLinkUrl(browser, connectionId);
      const callbackUrl = fake.authorize(authorizationUrl, { sub: newSub() });
      await browser.fetch(callbackUrl);
      const links = await findAccountsLinks(userId);
      const auditOutput = vi.spyOn(console, "info").mockImplementation(() => {});

      const response = await browser.fetch(callbackUrl);

      expect(errorOf(response)).toMatch(/^state_/);
      expect(await findAccountsLinks(userId)).toEqual(links);
      expect(accountsLinkAudits(auditOutput)).not.toContainEqual(
        expect.objectContaining({ outcome: "SUCCESS" }),
      );
    });

    it("ID Tokenを直接渡す連携は、404 PROVIDER_NOT_FOUNDで受け付けない", async () => {
      const { browser, userId } = await signInAsNewUser();

      const response = await browser.postJson("/api/auth/link-social", {
        provider: providerIdOf(connectionId),
        idToken: { token: "x.y.z" },
      });

      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ code: "PROVIDER_NOT_FOUND" });
      expect(await findAccountsLinks(userId)).toEqual([]);
    });

    it.each([
      [
        "POSTのcallback",
        () =>
          createTestBrowser().fetch(`/api/auth/callback/${providerIdOf(connectionId)}`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: "code=x&state=y",
          }),
      ],
      [
        "検証に失敗するcallback",
        () =>
          createTestBrowser().fetch(
            `/api/auth/callback/${providerIdOf(connectionId)}?state=a&state=b`,
          ),
      ],
    ])("未ログインの%sでは、連携の監査を記録しない", async (_, request) => {
      const auditOutput = vi.spyOn(console, "info").mockImplementation(() => {});

      await request();

      expect(accountsLinkAudits(auditOutput)).toEqual([]);
    });
  });

  // --------------------------------------------------
  // ログインへの流用
  // --------------------------------------------------

  describe("ログインへの流用", () => {
    /**
     * Googleのログインを始めたstate・nonce・PKCEを使い回して、Accountsの認可要求を作る。
     */
    async function forgeAuthorizationFromGoogleSignIn(browser: TestBrowser): Promise<string> {
      const start = await browser.postJson("/api/auth/sign-in/social", {
        provider: "google",
        callbackURL: "/",
      });
      const google = new URL((await start.json<{ url: string }>()).url).searchParams;
      const forged = new URL(fake.authorizationEndpoint);
      forged.search = new URLSearchParams({
        response_type: "code",
        client_id: testClientIdOf(connectionId),
        redirect_uri: redirectUriOf(APP_ORIGIN, connectionId),
        scope: "openid",
        state: google.get("state") ?? "",
        nonce: google.get("nonce") ?? "",
        code_challenge: google.get("code_challenge") ?? "",
        code_challenge_method: "S256",
      }).toString();
      return forged.toString();
    }

    /**
     * Pointsの利用者の数を返す。
     */
    async function countUsers(): Promise<number> {
      return (await env.DB.prepare("SELECT COUNT(*) AS count FROM user").first<number>("count"))!;
    }

    it("Googleのログインのstateを使い回しても、未連携のAccountsユーザーで利用者もセッションも作らない", async () => {
      const browser = createTestBrowser();
      const forged = await forgeAuthorizationFromGoogleSignIn(browser);
      const usersBefore = await countUsers();

      const response = await browser.fetch(fake.authorize(forged, { sub: newSub() }));

      // Googleのログインのstateはnonceを持たないため、ID Tokenを検証する前に止まる。
      expect(errorOf(response)).toBe("nonce_binding_missing");
      expect(await countUsers()).toBe(usersBefore);
      expect(await (await browser.fetch("/api/auth/get-session")).json()).toBeNull();
    });

    it("連携済みのAccountsユーザーでも、その本人としてログインさせない", async () => {
      const owner = await signInAsNewUser();
      const sub = newSub();
      await linkAccountsWith(owner.browser, fake, connectionId, { sub });
      const browser = createTestBrowser();
      const forged = await forgeAuthorizationFromGoogleSignIn(browser);

      const response = await browser.fetch(fake.authorize(forged, { sub }));

      expect(errorOf(response)).toBe("nonce_binding_missing");
      expect(await (await browser.fetch("/api/auth/get-session")).json()).toBeNull();
    });
  });

  // --------------------------------------------------
  // 連携の解除
  // --------------------------------------------------

  describe("連携の解除", () => {
    it("標準のunlinkAccountで指定した連携だけを削除し、ほかの連携とログイン手段を保つ", async () => {
      const browser = createTestBrowser();
      const google = googleLogin();
      await signInWith(browser, google);
      const userId = await findLoginOwnerId(google);
      const removed = newSub();
      const kept = newSub();
      await linkAccountsWith(browser, fake, connectionId, { sub: removed });
      await linkAccountsWith(browser, fake, connectionId, { sub: kept });
      const removedId = (await findAccountsLinks(userId)).find(
        ({ accountId }) => accountId === removed,
      )!.id;
      const auditOutput = vi.spyOn(console, "info").mockImplementation(() => {});

      const response = await browser.postJson("/api/auth/unlink-account", { accountId: removedId });

      expect(response.status).toBe(200);
      expect((await findAccountsLinks(userId)).map(({ accountId }) => accountId)).toEqual([kept]);
      expect(await findLoginOwnerId(google)).toBe(userId);
      expect(accountsLinkAudits(auditOutput)).toEqual([
        {
          app: "points",
          level: "info",
          event: "AUDIT",
          environment: "local",
          operation: "unlinkAccountsUser",
          outcome: "SUCCESS",
          code: "OK",
          resourceType: "ACCOUNTS_LINK",
          requestId: expect.any(String),
          timestamp: expect.any(String),
        },
      ]);
    });
  });
});
