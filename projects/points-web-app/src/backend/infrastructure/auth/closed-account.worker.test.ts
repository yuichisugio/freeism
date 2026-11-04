import { env } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";

import {
  findLoginOwnerId,
  githubLogin,
  googleLogin,
  signInWith,
} from "../../test/support/oauth-login";
import { createTestBrowser, type TestBrowser } from "../../test/support/test-browser";

/**
 * 退会済み（`CLOSED`）の本人が使える認証の経路を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会ボタン
 */
describe("退会済みの本人の認証", () => {
  it("セッションの取得・アカウントの一覧・ログアウトはできる", async () => {
    const { browser, userId } = await signInAsClosedUser();

    const session = await browser.fetch("/api/auth/get-session");
    const deviceSessions = await browser.fetch("/api/auth/multi-session/list-device-sessions");
    const signOut = await browser.postJson("/api/auth/sign-out", {});

    expect(session.status).toBe(200);
    expect(await session.json()).toMatchObject({ user: { id: userId } });
    expect(deviceSessions.status).toBe(200);
    expect(signOut.status).toBe(200);
    expect(await (await browser.fetch("/api/auth/get-session")).json()).toBeNull();
  });

  it("ログイン中のまま、別のアカウントを追加できる", async () => {
    const { browser } = await signInAsClosedUser();
    const added = googleLogin();

    const response = await signInWith(browser, added);

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/");
    const session = await browser.fetch("/api/auth/get-session");
    expect(await session.json()).toMatchObject({ user: { id: await findLoginOwnerId(added) } });
  });

  it.each([
    [
      "ログイン手段の連携",
      (browser: TestBrowser) =>
        browser.postJson("/api/auth/link-social", { provider: "google", callbackURL: "/" }),
    ],
    [
      "連携の解除",
      (browser: TestBrowser) =>
        browser.postJson("/api/auth/unlink-account", { accountId: "unknown-account" }),
    ],
    ["ログイン手段の一覧", (browser: TestBrowser) => browser.fetch("/api/auth/list-accounts")],
  ])("%sは 403 ACCOUNT_CLOSED で拒否する", async (_, request) => {
    const { browser } = await signInAsClosedUser();

    const response = await request(browser);

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "ACCOUNT_CLOSED" });
  });
});

// --------------------------------------------------

/**
 * 新しいブラウザでGitHubからログインし、その本人を退会済みにする。
 */
async function signInAsClosedUser(): Promise<{ browser: TestBrowser; userId: string }> {
  const browser = createTestBrowser();
  const login = githubLogin();
  await signInWith(browser, login);
  const userId = await findLoginOwnerId(login);
  await env.DB.prepare("UPDATE user SET points_status = 'CLOSED' WHERE id = ?").bind(userId).run();
  return { browser, userId };
}
