import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import { describe, expect, it } from "vite-plus/test";

import { TestBrowser } from "../../test/support/browser.ts";
import { pointsConnectionFactory } from "../../test/support/factories.ts";
import { mockGitHub, mockGoogle, useMockNetwork } from "../../test/support/login-providers.ts";
import { account, session, user } from "../db/schema/auth.ts";
import { createAuth } from "./auth.ts";

/**
 * ログイン手段の追加と、本人対応の保持を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 */

const db = drizzle(env.DB);
const auth = createAuth(env);
const network = useMockNetwork();

const LINKED = `${env.APP_ORIGIN}/settings/login-methods?linkResult=LINKED`;
const LINK_ERROR = `${env.APP_ORIGIN}/settings/login-methods`;
const GITHUB_LINK = { provider: "github", callbackURL: LINKED, errorCallbackURL: LINK_ERROR };

/** 認証元の本人を作る。 */
function createIdentity() {
  return {
    accountId: String(Math.floor(Math.random() * 1e12)),
    email: `${nanoid()}@example.com`,
    name: "実名 太郎",
  };
}

/** 新しい本人としてGoogleでログインしたブラウザと、利用者IDを返す。 */
async function signInWithGoogle() {
  network.use(...mockGoogle(createIdentity()));
  const browser = new TestBrowser(auth, env.APP_ORIGIN);
  await browser.signIn({ provider: "google", callbackURL: `${env.APP_ORIGIN}/` });
  const session = await browser.getSession();
  return { browser, userId: session!.user.id };
}

/** 本人の`account`の行を読む。 */
function listAccounts(userId: string) {
  return db.select().from(account).where(eq(account.userId, userId));
}

describe("ログイン手段の追加", () => {
  it("同じ本人へGitHubを加え、表示名を保ち、トークンを保存しない", async () => {
    const { browser, userId } = await signInWithGoogle();
    await db.update(user).set({ name: "本人の表示名" }).where(eq(user.id, userId));
    const github = createIdentity();
    network.use(...mockGitHub(github));

    const url = await browser.startOAuth("/link-social", GITHUB_LINK);
    const response = await browser.returnFromProvider(url);

    expect(url.searchParams.get("prompt")).toBe("select_account");
    expect(response.headers.get("location")).toBe(LINKED);
    const accounts = await listAccounts(userId);
    expect(accounts.map(({ providerId }) => providerId).sort()).toEqual(["github", "google"]);
    expect(accounts.find(({ providerId }) => providerId === "github")).toMatchObject({
      accountId: github.accountId,
      accessToken: null,
      scope: null,
    });
    const [saved] = await db.select().from(user).where(eq(user.id, userId));
    expect(saved).toMatchObject({ name: "本人の表示名", image: null });
  });

  it("別の本人に対応するGitHubは加えられず、元の対応を保つ", async () => {
    const github = createIdentity();
    network.use(...mockGitHub(github));
    const owner = new TestBrowser(auth, env.APP_ORIGIN);
    await owner.signIn({ provider: "github", callbackURL: `${env.APP_ORIGIN}/` });
    const ownerSession = await owner.getSession();
    const { browser, userId } = await signInWithGoogle();

    const response = await browser.returnFromProvider(
      await browser.startOAuth("/link-social", GITHUB_LINK),
    );

    expect(new URL(response.headers.get("location")!).searchParams.get("error")).toBe(
      "account_already_linked_to_different_user",
    );
    expect(await listAccounts(userId)).toHaveLength(1);
    expect(await listAccounts(ownerSession!.user.id)).toMatchObject([
      { accountId: github.accountId },
    ]);
  });
});

describe("連携の横取り", () => {
  // 別のブラウザでの完了は、stateのCookieで見分ける。
  it.each(["https", "http"])(
    "%sで始めた連携のURLを別の人が開いても、始めた人へ連携しない",
    async (scheme) => {
      const origin = "https://markets.freeism.app";
      const production = createAuth({
        ...env,
        APP_ORIGIN: origin,
        OAUTH_PROXY_PRODUCTION_URL: origin,
      });
      network.use(...mockGoogle(createIdentity()), ...mockGitHub(createIdentity()));
      const attacker = new TestBrowser(production, origin);
      await attacker.signIn({ provider: "google", callbackURL: `${origin}/` });
      const attackerSession = await attacker.getSession();
      const response = await attacker.fetch(
        `${scheme}://markets.freeism.app/api/auth/link-social`,
        { body: { provider: "github", callbackURL: `${origin}/`, disableRedirect: true } },
      );
      const { url } = await response.json<{ url: string }>();

      const victim = new TestBrowser(production, origin);
      const callback = await victim.returnFromProvider(new URL(url));
      await victim.fetch(callback.headers.get("location")!);

      expect(await listAccounts(attackerSession!.user.id)).toMatchObject([
        { providerId: "google" },
      ]);
    },
  );
});

describe("連携の解除", () => {
  it.each(["google", "github", "points-local"])(
    "%sの行は、標準の解除で削除できない",
    async (providerId) => {
      const { browser, userId } = await signInWithGoogle();
      await pointsConnectionFactory.create({ userId, providerId: "points-local" });
      await pointsConnectionFactory.create({ userId, providerId: "github" });
      const before = await listAccounts(userId);
      const target = before.find((row) => row.providerId === providerId);

      const response = await browser.fetch("/unlink-account", { body: { accountId: target!.id } });

      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ code: "ACCOUNT_DELETION_FORBIDDEN" });
      expect(await listAccounts(userId)).toEqual(before);
    },
  );

  it("ログインから日がたった本人も、Accounts連携の行を標準の解除で削除できる", async () => {
    const { browser, userId } = await signInWithGoogle();
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    await db.update(session).set({ createdAt: threeDaysAgo }).where(eq(session.userId, userId));
    const { id } = await pointsConnectionFactory.create({ userId, providerId: "accounts" });

    const response = await browser.fetch("/unlink-account", { body: { accountId: id } });

    expect(response.status).toBe(200);
    expect(await listAccounts(userId)).toMatchObject([{ providerId: "google" }]);
  });
});

describe("連携の一覧", () => {
  it("トークンと取得済みの外部アカウントを、標準の一覧に出さない", async () => {
    const { browser, userId } = await signInWithGoogle();
    await pointsConnectionFactory.create({
      userId,
      accessToken: "secret-access-token",
      refreshToken: "secret-refresh-token",
      verifiedAccounts: '["secret-verified-account"]',
    });

    const response = await browser.fetch("/list-accounts");
    const body = await response.text();

    expect(JSON.parse(body)).toHaveLength(2);
    expect(body).not.toContain("secret-");
  });
});

describe("退会済みの本人", () => {
  it("ログイン手段の追加と連携の解除を、ACCOUNT_CLOSEDで拒否する", async () => {
    const { browser, userId } = await signInWithGoogle();
    const { id } = await pointsConnectionFactory.create({ userId, providerId: "accounts" });
    await db.update(user).set({ profileStatus: "CLOSED" }).where(eq(user.id, userId));

    const linkResponse = await browser.fetch("/link-social", { body: GITHUB_LINK });
    const unlinkResponse = await browser.fetch("/unlink-account", { body: { accountId: id } });

    expect(linkResponse.status).toBe(403);
    expect(await linkResponse.json()).toMatchObject({ code: "ACCOUNT_CLOSED" });
    expect(unlinkResponse.status).toBe(403);
    expect(await unlinkResponse.json()).toMatchObject({ code: "ACCOUNT_CLOSED" });
    expect(await listAccounts(userId)).toHaveLength(2);
  });
});
