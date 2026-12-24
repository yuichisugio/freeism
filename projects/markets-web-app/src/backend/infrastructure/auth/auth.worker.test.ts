import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import { describe, expect, it } from "vite-plus/test";

import { createSignedInUser } from "../../test/support/auth.ts";
import { TestBrowser } from "../../test/support/browser.ts";
import { mockGitHub, mockGoogle, useMockNetwork } from "../../test/support/login-providers.ts";
import { session } from "../db/schema/auth.ts";
import { createAuth } from "./auth.ts";

/**
 * セッション・Cookie・回数制限・経路の、環境に合わせた設定を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#better-auth共通設定
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#cookiecsrforigin
 */

const DAY = 24 * 60 * 60 * 1000;

const db = drizzle(env.DB);
const auth = createAuth(env);
const network = useMockNetwork();

/** 認証元の本人を作る。 */
function createIdentity() {
  return { accountId: String(Math.floor(Math.random() * 1e12)), email: "a@example.com", name: "a" };
}

describe("セッション", () => {
  it("最後の更新から1日を過ぎた利用で、有効期間をその時点から7日へ延ばす", async () => {
    const { userId, headers } = await createSignedInUser();
    const readExpiresAt = async () => {
      const [row] = await db.select().from(session).where(eq(session.userId, userId));
      return row!.expiresAt.getTime();
    };
    expect(Math.abs((await readExpiresAt()) - Date.now() - 7 * DAY)).toBeLessThan(60_000);

    const withinOneDay = new Date(Date.now() + 6 * DAY + 60 * 60 * 1000);
    await db.update(session).set({ expiresAt: withinOneDay }).where(eq(session.userId, userId));
    await auth.api.getSession({ headers });
    expect(await readExpiresAt()).toBe(withinOneDay.getTime());

    const afterOneDay = new Date(Date.now() + 5 * DAY);
    await db.update(session).set({ expiresAt: afterOneDay }).where(eq(session.userId, userId));
    await auth.api.getSession({ headers });
    expect(Math.abs((await readExpiresAt()) - Date.now() - 7 * DAY)).toBeLessThan(60_000);
  });

  it("同じブラウザで2つのアカウントにログインし、切り替え、まとめてログアウトできる", async () => {
    const browser = new TestBrowser(auth, env.APP_ORIGIN);
    const callbackURL = `${env.APP_ORIGIN}/`;
    network.use(...mockGoogle(createIdentity()), ...mockGitHub(createIdentity()));
    await browser.signIn({ provider: "google", callbackURL });
    const first = (await browser.getSession())!;
    await browser.signIn({ provider: "github", callbackURL });
    const second = (await browser.getSession())!;

    const devices = await browser.fetch("/multi-session/list-device-sessions");
    const listed = await devices.json<{ user: { id: string } }[]>();
    await browser.fetch("/multi-session/set-active", {
      body: { sessionToken: first.session.token },
    });
    const active = (await browser.getSession())!;
    await browser.fetch("/sign-out", { body: {} });

    expect(second.user.id).not.toBe(first.user.id);
    expect(listed.map(({ user }) => user.id).sort()).toEqual(
      [first.user.id, second.user.id].sort(),
    );
    expect(active.user.id).toBe(first.user.id);
    expect(await browser.getSession()).toBeNull();
    expect(await db.select().from(session).where(eq(session.userId, second.user.id))).toEqual([]);
  });
});

describe("Cookie", () => {
  it.each([
    ["http://localhost:3001", "markets.session_token", false],
    ["https://markets.freeism.app", "__Secure-markets.session_token", true],
  ])("%sでは、対象ホストだけに送る%sを使う", async (origin, name, secure) => {
    network.use(...mockGoogle(createIdentity()));
    const browser = new TestBrowser(
      createAuth({ ...env, APP_ORIGIN: origin, OAUTH_PROXY_PRODUCTION_URL: origin }),
      origin,
    );

    const response = await browser.signIn({ provider: "google", callbackURL: `${origin}/` });

    const cookie = response.headers.getSetCookie().find((value) => value.startsWith(`${name}=`));
    const attributes = cookie?.split("; ").slice(1);
    expect(attributes).toEqual(expect.arrayContaining(["HttpOnly", "SameSite=Lax", "Path=/"]));
    expect(attributes?.includes("Secure")).toBe(secure);
    expect(cookie).not.toMatch(/domain=/i);
  });
});

describe("要求の受付", () => {
  it.each([
    ["/update-user", { name: "変更" }],
    ["/get-access-token", { providerId: "points-local" }],
    ["/refresh-token", { providerId: "points-local" }],
    ["/delete-user", {}],
  ])("標準の%sは、ブラウザから使えない", async (path, body) => {
    const { headers } = await createSignedInUser();

    const response = await new TestBrowser(auth, env.APP_ORIGIN).fetch(path, { headers, body });

    expect(response.status).toBe(404);
  });

  it("ほかのoriginからの、Cookieを使う更新を拒否する", async () => {
    const { headers } = await createSignedInUser();
    headers.set("origin", "https://evil.example.com");

    const response = await new TestBrowser(auth, env.APP_ORIGIN).fetch("/sign-out", {
      headers,
      body: {},
    });

    expect(response.status).toBe(403);
    expect(await auth.api.getSession({ headers })).not.toBeNull();
  });

  it("接続元IPごとに回数を制限する", async () => {
    const browser = new TestBrowser(auth, env.APP_ORIGIN);
    const start = () =>
      browser.fetch("/sign-in/social", {
        body: { provider: "google", callbackURL: `${env.APP_ORIGIN}/` },
      });
    const statuses: number[] = [];
    while (statuses.length < 20 && statuses.at(-1) !== 429) statuses.push((await start()).status);

    const other = await new TestBrowser(auth, env.APP_ORIGIN).fetch("/sign-in/social", {
      body: { provider: "google", callbackURL: `${env.APP_ORIGIN}/` },
    });

    expect(statuses[0]).toBe(200);
    expect(statuses.at(-1)).toBe(429);
    expect(other.status).toBe(200);
  });

  it("認証エラーを、コードを保ったまま要求の言語で返す", async () => {
    const { headers } = await createSignedInUser();
    const requestError = async (language: string) => {
      headers.set("accept-language", language);
      const response = await new TestBrowser(auth, env.APP_ORIGIN).fetch("/unlink-account", {
        headers,
        body: { accountId: nanoid() },
      });
      return response.json<{ code: string; message: string }>();
    };

    const japanese = await requestError("ja");
    const english = await requestError("en");

    expect(japanese.code).toBe(english.code);
    expect(japanese.message).toMatch(/[ぁ-ん]/);
    expect(english.message).toMatch(/^[ -~]+$/);
  });
});

describe("認証鍵", () => {
  it("鍵を替えた後も、前の鍵で暗号化した値を復号できる", async () => {
    const previousKey = "1:previous-secret-0123456789-abcdefghijkl";
    const previous = createAuth({ ...env, BETTER_AUTH_SECRETS: previousKey });
    const current = createAuth({
      ...env,
      BETTER_AUTH_SECRETS: `2:current-secret-0123456789-abcdefghijklm,${previousKey}`,
    });
    const encrypted = await symmetricEncrypt({
      key: (await previous.$context).secretConfig,
      data: "refresh-token",
    });

    const key = (await current.$context).secretConfig;
    expect(await symmetricDecrypt({ key, data: encrypted })).toBe("refresh-token");
    expect(key).toMatchObject({ currentVersion: 2 });
  });

  it.each(["", "secret-without-version", "1:", "1:first,1:second"])(
    "形式の誤った鍵 %j では、認証を始めない",
    async (secrets) => {
      const { $context } = createAuth({ ...env, BETTER_AUTH_SECRETS: secrets });

      await expect($context).rejects.toThrow("secret");
    },
  );
});
