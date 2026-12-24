import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import { describe, expect, it } from "vite-plus/test";

import { TestBrowser } from "../../test/support/browser.ts";
import { mockGitHub, mockGoogle, useMockNetwork } from "../../test/support/login-providers.ts";
import { account, session, user } from "../db/schema/auth.ts";
import { createAuth } from "./auth.ts";

/**
 * Google・GitHubのログインの開始から、本人とセッションの保存までを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 */

const db = drizzle(env.DB);
const auth = createAuth(env);
const network = useMockNetwork();

const HOME = `${env.APP_ORIGIN}/`;
const WELCOME = `${env.APP_ORIGIN}/settings?welcome=1`;
const AUTH_ERROR = `${env.APP_ORIGIN}/auth/error`;
const LOGIN = { callbackURL: HOME, newUserCallbackURL: WELCOME, errorCallbackURL: AUTH_ERROR };

/** 認証元の本人を作る。 */
function createIdentity() {
  return {
    accountId: String(Math.floor(Math.random() * 1e12)),
    email: `${nanoid()}@example.com`,
    name: "実名 太郎",
  };
}

/** 認証元のアカウントに対応する、保存済みの本人とアカウントを読む。 */
async function findLogin(providerId: string, accountId: string) {
  const rows = await db
    .select()
    .from(account)
    .innerJoin(user, eq(user.id, account.userId))
    .where(eq(account.accountId, accountId));
  return rows.find((row) => row.account.providerId === providerId);
}

describe("初回のログイン", () => {
  it.each([
    ["google", mockGoogle],
    ["github", mockGitHub],
  ])("%sの個人情報とトークンを保存せずに、本人を登録する", async (provider, mockProvider) => {
    const identity = createIdentity();
    network.use(...mockProvider(identity));
    const browser = new TestBrowser(auth, env.APP_ORIGIN);

    const response = await browser.signIn({ provider, ...LOGIN });

    expect(response.headers.get("location")).toBe(WELCOME);
    const login = await findLogin(provider, identity.accountId);
    expect(login?.user).toMatchObject({
      id: expect.stringMatching(/^[\w-]{21}$/),
      name: "仮ユーザー",
      email: expect.stringMatching(/^[0-9a-f-]{36}@users\.invalid$/),
      emailVerified: false,
      image: null,
      role: "user",
      profileStatus: "ACTIVE",
      externalAccounts: "[]",
    });
    expect(login?.account).toMatchObject({
      accessToken: null,
      refreshToken: null,
      idToken: null,
      accessTokenExpiresAt: null,
      refreshTokenExpiresAt: null,
      scope: null,
      password: null,
      verifiedAccounts: null,
    });
    expect(await browser.getSession()).toMatchObject({ user: { id: login?.user.id } });
  });

  it("セッションに、接続元のIPアドレスとUser-Agentを保存する", async () => {
    const identity = createIdentity();
    network.use(...mockGoogle(identity));
    const browser = new TestBrowser(auth, env.APP_ORIGIN);

    await browser.signIn({ provider: "google", ...LOGIN });

    const login = await findLogin("google", identity.accountId);
    const sessions = await db.select().from(session).where(eq(session.userId, login!.user.id));
    expect(sessions).toMatchObject([{ ipAddress: browser.ip, userAgent: "test-browser" }]);
  });

  it("同じメールのGoogleとGitHubを、別々の本人として登録する", async () => {
    const google = createIdentity();
    const github = { ...createIdentity(), email: google.email };
    network.use(...mockGoogle(google), ...mockGitHub(github));

    await new TestBrowser(auth, env.APP_ORIGIN).signIn({ provider: "google", ...LOGIN });
    await new TestBrowser(auth, env.APP_ORIGIN).signIn({ provider: "github", ...LOGIN });

    const googleLogin = await findLogin("google", google.accountId);
    const githubLogin = await findLogin("github", github.accountId);
    expect(googleLogin).toBeDefined();
    expect(githubLogin).toBeDefined();
    expect(googleLogin?.user.id).not.toBe(githubLogin?.user.id);
  });
});

describe("2回目以降のログイン", () => {
  it.each([
    ["google", mockGoogle],
    ["github", mockGitHub],
  ])(
    "%sの名前とメールが変わっても、同じ本人でログインし、登録した表示名を保つ",
    async (provider, mockProvider) => {
      const identity = createIdentity();
      network.use(...mockProvider(identity));
      await new TestBrowser(auth, env.APP_ORIGIN).signIn({ provider, ...LOGIN });
      const first = await findLogin(provider, identity.accountId);
      await db.update(user).set({ name: "本人の表示名" }).where(eq(user.id, first!.user.id));
      network.use(
        ...mockProvider({ ...identity, name: "changed", email: `${nanoid()}@example.com` }),
      );
      const browser = new TestBrowser(auth, env.APP_ORIGIN);

      const response = await browser.signIn({ provider, ...LOGIN });

      expect(response.headers.get("location")).toBe(HOME);
      const second = await findLogin(provider, identity.accountId);
      expect(second?.user).toMatchObject({
        id: first?.user.id,
        name: "本人の表示名",
        email: first?.user.email,
      });
      expect(second?.account).toMatchObject({ accessToken: null, idToken: null, scope: null });
      expect(await browser.getSession()).toMatchObject({ user: { id: first?.user.id } });
    },
  );

  it("退会済みの本人も、同じ本人でログインできる", async () => {
    const identity = createIdentity();
    network.use(...mockGoogle(identity));
    await new TestBrowser(auth, env.APP_ORIGIN).signIn({ provider: "google", ...LOGIN });
    const first = await findLogin("google", identity.accountId);
    await db.update(user).set({ profileStatus: "CLOSED" }).where(eq(user.id, first!.user.id));
    const browser = new TestBrowser(auth, env.APP_ORIGIN);

    await browser.signIn({ provider: "google", ...LOGIN });

    expect(await browser.getSession()).toMatchObject({
      user: { id: first?.user.id, profileStatus: "CLOSED" },
    });
  });
});

describe("認証の開始と失敗", () => {
  it.each(["google", "github"])("%sへ、毎回のアカウントの選択を求める", async (provider) => {
    const browser = new TestBrowser(auth, env.APP_ORIGIN);

    const url = await browser.startOAuth("/sign-in/social", { provider, ...LOGIN });

    expect(url.searchParams.get("prompt")).toBe("select_account");
    expect(url.searchParams.get("redirect_uri")).toBe(
      `${env.APP_ORIGIN}/api/auth/callback/${provider}`,
    );
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  });

  it("同意を拒否すると、本人を作らずに認証エラー画面へ戻す", async () => {
    const browser = new TestBrowser(auth, env.APP_ORIGIN);
    const url = await browser.startOAuth("/sign-in/social", { provider: "google", ...LOGIN });
    const state = url.searchParams.get("state");

    const response = await browser.fetch(`/callback/google?error=access_denied&state=${state}`);

    expect(response.headers.get("location")).toBe(`${AUTH_ERROR}?error=access_denied`);
    expect(await browser.getSession()).toBeNull();
  });

  it("開始していない認証の戻りは、認証エラー画面へ移す", async () => {
    const browser = new TestBrowser(auth, env.APP_ORIGIN);

    const response = await browser.fetch("/callback/google?code=code&state=unknown");

    expect(response.headers.get("location")).toMatch(/^\/auth\/error\?error=state_/);
  });

  it("Marketsの外の戻り先では、認証を始めない", async () => {
    const browser = new TestBrowser(auth, env.APP_ORIGIN);

    const response = await browser.fetch("/sign-in/social", {
      body: { provider: "google", callbackURL: "https://evil.example.com/" },
    });

    expect(response.status).toBe(403);
  });
});

describe("PRプレビューのログイン", () => {
  const stagingOrigin = "https://staging.markets.freeism.app";
  const previewOrigin = "https://markets-pr-12-markets-worker-staging.example.workers.dev";
  const sharedEnv = {
    ...env,
    OAUTH_PROXY_PRODUCTION_URL: stagingOrigin,
    PREVIEW_WORKERS_SUBDOMAIN: "example",
  };
  const staging = createAuth({ ...sharedEnv, APP_ORIGIN: stagingOrigin });
  const preview = createAuth({ ...sharedEnv, APP_ORIGIN: previewOrigin });

  it("stagingのcallbackで認証し、プレビューでログインする", async () => {
    const identity = createIdentity();
    network.use(...mockGoogle(identity));
    const stagingBrowser = new TestBrowser(staging, stagingOrigin);
    const previewBrowser = new TestBrowser(preview, previewOrigin);

    const url = await previewBrowser.startOAuth("/sign-in/social", {
      provider: "google",
      callbackURL: `${previewOrigin}/`,
      newUserCallbackURL: `${previewOrigin}/settings?welcome=1`,
      errorCallbackURL: `${previewOrigin}/auth/error`,
    });
    const stagingResponse = await stagingBrowser.returnFromProvider(url);
    const previewResponse = await previewBrowser.fetch(stagingResponse.headers.get("location")!);

    expect(url.searchParams.get("redirect_uri")).toBe(`${stagingOrigin}/api/auth/callback/google`);
    expect(previewResponse.headers.get("location")).toBe(`${previewOrigin}/settings?welcome=1`);
    const login = await findLogin("google", identity.accountId);
    expect(login?.user).toMatchObject({ name: "仮ユーザー", image: null, emailVerified: false });
    expect(login?.account).toMatchObject({ accessToken: null, refreshToken: null, scope: null });
    expect(await previewBrowser.getSession()).toMatchObject({ user: { id: login?.user.id } });
    expect(await stagingBrowser.getSession()).toBeNull();
  });

  it.each([
    ["PRプレビュー", previewOrigin, 200],
    ["ほかのworkers.dev", "https://markets-pr-12-markets-worker-staging.other.workers.dev", 403],
    ["ほかのWorker", "https://other-worker.example.workers.dev", 403],
  ])("stagingは、%s（%s）への戻り先に%iを返す", async (_, origin, status) => {
    const browser = new TestBrowser(staging, stagingOrigin);

    const response = await browser.fetch("/sign-in/social", {
      body: { provider: "google", callbackURL: `${origin}/` },
    });

    expect(response.status).toBe(status);
  });
});
