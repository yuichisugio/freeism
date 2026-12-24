import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { delay, http, HttpResponse } from "msw";
import { nanoid } from "nanoid";
import { describe, expect, it } from "vite-plus/test";

import { TestBrowser } from "../../test/support/browser.ts";
import { pointsConnectionFactory } from "../../test/support/factories.ts";
import { mockGoogle, useMockNetwork } from "../../test/support/login-providers.ts";
import {
  createAccountsServer,
  createPointsServer,
  FakeOAuthServer,
} from "../../test/support/oauth-server.ts";
import { account, user } from "../db/schema/auth.ts";
import { type Auth, createAuth } from "./auth.ts";
import { createTokenCipher } from "./token-cipher.ts";

/**
 * PointsとAccountsの認証元の登録と、連携の保存を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#連携の開始
 */

const db = drizzle(env.DB);
const auth = createAuth(env);
const network = useMockNetwork();

const POINTS_LINK = {
  provider: "points-local",
  callbackURL: `${env.APP_ORIGIN}/settings/points-connection?linkResult=LINKED`,
  errorCallbackURL: `${env.APP_ORIGIN}/settings/points-connection`,
};
const ACCOUNTS_LINK = {
  provider: "accounts",
  callbackURL: `${env.APP_ORIGIN}/settings/accounts-connection?linkResult=LINKED`,
  errorCallbackURL: `${env.APP_ORIGIN}/settings/accounts-connection`,
};

/** 新しい本人としてログインしたブラウザと、利用者IDを返す。 */
async function openSignedInBrowser(instance: Auth = auth) {
  network.use(...mockGoogle({ accountId: nanoid(), email: "real@example.com", name: "実名" }));
  const browser = new TestBrowser(instance, env.APP_ORIGIN);
  await browser.signIn({ provider: "google", callbackURL: `${env.APP_ORIGIN}/` });
  return { browser, userId: (await browser.getSession())!.user.id };
}

/** 本人の連携の行を読む。 */
async function listLinked(userId: string) {
  const rows = await db.select().from(account).where(eq(account.userId, userId));
  return rows.filter(({ providerId }) => providerId !== "google");
}

/** 連携を始めて同意し、最後の戻り先を返す。 */
async function link(
  browser: TestBrowser,
  server: FakeOAuthServer,
  start: typeof POINTS_LINK,
  approval: { sub: string; scope?: string },
) {
  const url = await browser.startOAuth("/link-social", start);
  server.approve(url, approval);
  const response = await browser.returnFromProvider(url);
  return new URL(response.headers.get("location")!);
}

/** Pointsの代わりを用意する。 */
function startPoints() {
  const points = createPointsServer();
  network.use(...points.handlers);
  return points;
}

describe("Points連携", () => {
  it("名義の選択・4つのscope・Points APIのリソースを、PKCEとnonceを付けて要求する", async () => {
    startPoints();
    const { browser } = await openSignedInBrowser();

    const url = await browser.startOAuth("/link-social", POINTS_LINK);

    expect(`${url.origin}${url.pathname}`).toBe("http://localhost:3000/api/auth/oauth2/authorize");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      prompt: "select_account",
      scope: "openid offline_access points:read points:edit",
      resource: "http://localhost:3000/api/v1",
      redirect_uri: `${env.APP_ORIGIN}/api/auth/callback/points-local`,
      code_challenge_method: "S256",
      nonce: expect.any(String),
    });
  });

  it("トークンを暗号化して本人の連携に保存し、認証元の本人情報を使わない", async () => {
    const points = startPoints();
    const { browser, userId } = await openSignedInBrowser();
    const [before] = await db.select().from(user).where(eq(user.id, userId));
    const sub = nanoid();

    const location = await link(browser, points, POINTS_LINK, { sub });

    expect(location.href).toBe(POINTS_LINK.callbackURL);
    const [row, ...others] = await listLinked(userId);
    expect(others).toEqual([]);
    expect(row).toMatchObject({
      providerId: "points-local",
      accountId: sub,
      scope: "openid,offline_access,points:read,points:edit",
      idToken: null,
      refreshTokenExpiresAt: null,
    });
    expect(row!.accessTokenExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 800_000);
    expect(points.tokenRequests[0]!.get("resource")).toBe("http://localhost:3000/api/v1");
    const [issued] = points.issued;
    expect(JSON.stringify(row)).not.toContain(issued!.accessToken);
    expect(JSON.stringify(row)).not.toContain(issued!.refreshToken);
    const cipher = createTokenCipher(auth);
    expect(await cipher.decrypt(row!.accessToken!)).toBe(issued!.accessToken);
    expect(await cipher.decrypt(row!.refreshToken!)).toBe(issued!.refreshToken);
    expect(await db.select().from(user).where(eq(user.id, userId))).toEqual([before]);
  });

  it("確定失効した名義の再認可では、同じ連携へ新しいトークンを保存する", async () => {
    const points = startPoints();
    const { browser, userId } = await openSignedInBrowser();
    const connection = await pointsConnectionFactory.create({
      userId,
      accessToken: null,
      refreshToken: null,
    });

    await link(browser, points, POINTS_LINK, { sub: connection.accountId });

    expect(await listLinked(userId)).toMatchObject([
      {
        id: connection.id,
        accessToken: expect.any(String),
        refreshToken: expect.any(String),
      },
    ]);
  });

  it("別のPoints本人で認可すると、別名義の連携として加える", async () => {
    const points = startPoints();
    const { browser, userId } = await openSignedInBrowser();
    await link(browser, points, POINTS_LINK, { sub: "points-user-1" });
    await link(browser, points, POINTS_LINK, { sub: "points-user-2" });

    const accountIds = (await listLinked(userId)).map(({ accountId }) => accountId);
    expect(accountIds.sort()).toEqual(["points-user-1", "points-user-2"]);
  });

  it("解除済みでも、別のMarkets本人の連携がある名義は加えられない", async () => {
    const points = startPoints();
    const owner = await openSignedInBrowser();
    const connection = await pointsConnectionFactory.create({
      userId: owner.userId,
      accessToken: null,
      refreshToken: null,
    });
    const { browser, userId } = await openSignedInBrowser();

    const location = await link(browser, points, POINTS_LINK, { sub: connection.accountId });

    expect(location.searchParams.get("error")).toBe("account_already_linked_to_different_user");
    expect(await listLinked(userId)).toEqual([]);
    expect(await listLinked(owner.userId)).toEqual([connection]);
  });
});

describe("Points連携の失敗", () => {
  it.each(["openid", "offline_access", "points:read", "points:edit"])(
    "%sが許可されなければ、既存の連携を変えずに失敗として戻す",
    async (missing) => {
      const points = startPoints();
      const { browser, userId } = await openSignedInBrowser();
      const connection = await pointsConnectionFactory.create({ userId });
      const scope = "openid offline_access points:read points:edit".replace(missing, "").trim();

      const location = await link(browser, points, POINTS_LINK, {
        sub: connection.accountId,
        scope,
      });

      expect(location.pathname).toBe("/settings/points-connection");
      expect(location.searchParams.get("error")).toBe("invalid_code");
      expect(await listLinked(userId)).toEqual([connection]);
    },
  );

  it.each([
    ["Refresh Token", "refresh_token"],
    ["ID Token", "id_token"],
  ])("%sのない応答では、連携を保存しない", async (_, missing) => {
    const points = startPoints();
    const { browser, userId } = await openSignedInBrowser();
    const url = await browser.startOAuth("/link-social", POINTS_LINK);
    points.interceptTokenRequest = async () =>
      HttpResponse.json({
        access_token: "access",
        refresh_token: "refresh",
        id_token: await points.signIdToken({ sub: "a", nonce: url.searchParams.get("nonce") }),
        token_type: "DPoP",
        expires_in: 900,
        scope: "openid offline_access points:read points:edit",
        [missing]: undefined,
      });

    const response = await browser.returnFromProvider(url);

    expect(new URL(response.headers.get("location")!).searchParams.has("error")).toBe(true);
    expect(await listLinked(userId)).toEqual([]);
  });

  it("利用者がID Tokenとトークンを直接渡しても、連携を保存しない", async () => {
    const points = startPoints();
    const { browser, userId } = await openSignedInBrowser();
    const token = await points.signIdToken({ sub: "someone" });

    const response = await browser.fetch("/link-social", {
      body: { ...POINTS_LINK, idToken: { token, accessToken: "access", refreshToken: "refresh" } },
    });

    expect(response.status).toBe(401);
    expect(await listLinked(userId)).toEqual([]);
  });

  it.each([
    ["応答しない", () => HttpResponse.error()],
    ["500を返す", () => new HttpResponse(null, { status: 500 })],
    [
      "別のissuerを名乗る",
      (metadata: object) => HttpResponse.json({ ...metadata, issuer: "https://other.example" }),
    ],
    ...["authorization_endpoint", "token_endpoint", "jwks_uri"].map(
      (endpoint) =>
        [
          `別のoriginの${endpoint}を示す`,
          (metadata: object) =>
            HttpResponse.json({ ...metadata, [endpoint]: "https://other.example/path" }),
        ] as const,
    ),
  ] as const)("接続先が%sとき、連携を始めず、一時的な障害として返す", async (_, respond) => {
    const points = startPoints();
    network.use(
      http.get(`${points.origin}/.well-known/openid-configuration`, () => respond(points.metadata)),
    );
    const { browser } = await openSignedInBrowser();

    const response = await browser.fetch("/link-social", { body: POINTS_LINK });

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "DEPENDENCY_UNAVAILABLE" });
  });

  it("コールバックのときに接続先が応答しなければ、開始した画面へ失敗として戻す", async () => {
    const points = startPoints();
    const { browser, userId } = await openSignedInBrowser();
    const url = await browser.startOAuth("/link-social", POINTS_LINK);
    network.use(
      http.get(`${points.origin}/.well-known/openid-configuration`, () => HttpResponse.error()),
    );

    const response = await browser.returnFromProvider(url);

    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/settings/points-connection");
    expect(location.searchParams.has("error")).toBe(true);
    expect(await listLinked(userId)).toEqual([]);
  });
});

describe("Accounts連携", () => {
  it("scopeをopenidだけ、promptをconsentとし、トークンとscopeを保存しない", async () => {
    const accounts = createAccountsServer();
    network.use(...accounts.handlers);
    const { browser, userId } = await openSignedInBrowser();
    const sub = nanoid();

    const url = await browser.startOAuth("/link-social", ACCOUNTS_LINK);
    accounts.approve(url, { sub });
    const response = await browser.returnFromProvider(url);

    expect(url.origin).toBe(env.ACCOUNTS_ORIGIN);
    expect(url.searchParams.get("scope")).toBe("openid");
    expect(url.searchParams.get("prompt")).toBe("consent");
    expect(url.searchParams.has("resource")).toBe(false);
    expect(response.headers.get("location")).toBe(ACCOUNTS_LINK.callbackURL);
    expect(await listLinked(userId)).toMatchObject([
      {
        providerId: "accounts",
        accountId: sub,
        accessToken: null,
        refreshToken: null,
        accessTokenExpiresAt: null,
        scope: null,
      },
    ]);
  });
});

describe("認証元を登録する範囲", () => {
  it.each(["points-local", "accounts"])("%sでは、ログインできない", async (provider) => {
    startPoints();
    const browser = new TestBrowser(auth, env.APP_ORIGIN);

    const response = await browser.fetch("/sign-in/social", { body: { ...POINTS_LINK, provider } });

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "PROVIDER_NOT_FOUND" });
  });

  it("連携した後も、標準のアカウント情報から、本人と他人のトークンと情報を読めない", async () => {
    const points = startPoints();
    const owner = await openSignedInBrowser();
    await link(owner.browser, points, POINTS_LINK, { sub: nanoid() });
    const [connection] = await listLinked(owner.userId);
    const other = await openSignedInBrowser();

    for (const browser of [owner.browser, other.browser]) {
      for (const accountId of [connection!.id, connection!.accountId]) {
        const response = await browser.fetch(`/account-info?accountId=${accountId}`);
        const body = await response.text();
        expect(response.status).toBeGreaterThanOrEqual(400);
        expect(body).not.toContain(connection!.accountId);
        expect(body).not.toContain(points.issued[0]!.accessToken);
      }
    }
  });

  it("接続先が応答しない間も、ログイン・セッションの確認・ほかの接続先の連携ができる", async () => {
    const points = createPointsServer();
    const accounts = createAccountsServer();
    network.use(
      http.all(`${points.origin}/*`, () => HttpResponse.error()),
      ...accounts.handlers,
    );
    const { browser, userId } = await openSignedInBrowser();

    expect((await browser.fetch("/link-social", { body: POINTS_LINK })).status).toBe(503);

    await link(browser, accounts, ACCOUNTS_LINK, { sub: nanoid() });
    expect(await listLinked(userId)).toMatchObject([{ providerId: "accounts" }]);
    expect(await browser.getSession()).toMatchObject({ user: { id: userId } });
  });

  it("同時の要求の間で、登録した認証元が混ざらない", async () => {
    const points = startPoints();
    const accounts = createAccountsServer();
    network.use(
      ...accounts.handlers,
      http.get(`${points.origin}/.well-known/openid-configuration`, async () => {
        await delay(50);
        return HttpResponse.json(points.metadata);
      }),
    );
    const { browser } = await openSignedInBrowser();
    const visitor = new TestBrowser(auth, env.APP_ORIGIN);
    const startLogin = () => visitor.fetch("/sign-in/social", { body: POINTS_LINK });

    const [pointsUrl, accountsUrl, loginDuring] = await Promise.all([
      browser.startOAuth("/link-social", POINTS_LINK),
      browser.startOAuth("/link-social", ACCOUNTS_LINK),
      startLogin(),
    ]);
    const loginAfter = await startLogin();

    expect(pointsUrl.origin).toBe(points.origin);
    expect(accountsUrl.origin).toBe(accounts.origin);
    expect([loginDuring.status, loginAfter.status]).toEqual([404, 404]);
  });

  it("Pointsの接続先が複数あれば、選んだ接続先だけの鍵とエンドポイントを使う", async () => {
    const [local] = env.POINTS_PROVIDERS;
    const keys = JSON.parse(env.POINTS_PROVIDER_KEYS);
    const otherKeys = JSON.parse(env.ACCOUNTS_PROVIDER_KEYS);
    const second = { ...local, id: "second", origin: "https://second.example", clientId: "second" };
    const instance = createAuth({
      ...env,
      POINTS_PROVIDERS: [local, second] as unknown as Env["POINTS_PROVIDERS"],
      POINTS_PROVIDER_KEYS: JSON.stringify({ ...keys, second: otherKeys }),
    });
    const server = new FakeOAuthServer({ ...second, keys: otherKeys });
    network.use(...server.handlers);
    const { browser, userId } = await openSignedInBrowser(instance);

    await link(browser, server, { ...POINTS_LINK, provider: "points-second" }, { sub: nanoid() });

    expect(await listLinked(userId)).toMatchObject([{ providerId: "points-second" }]);
  });
});
