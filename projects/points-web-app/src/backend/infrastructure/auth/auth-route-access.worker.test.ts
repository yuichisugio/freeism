import { env } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";

import { findLoginOwnerId, googleLogin, signInWith } from "../../test/support/oauth-login";
import { createTestBrowser, type TestBrowser } from "../../test/support/test-browser";

/**
 * Points独自APIへ置き換えた標準の経路の無効化と、Adminプラグインの権限を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#better-auth共通設定
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
describe("Points独自APIへ置き換えた標準の経路", () => {
  it.each([
    ["/api/auth/update-user", { name: "変更した名前" }],
    ["/api/auth/organization/create", { name: "評価軸", slug: "evaluation-criterion-test" }],
  ])("ログイン中でも %s は 404 にする", async (path, body) => {
    const browser = createTestBrowser();
    await signInWith(browser, googleLogin());

    const response = await browser.postJson(path, body);

    expect(response.status).toBe(404);
  });
});

describe("Adminプラグインの権限", () => {
  it("appAdminは利用者の一覧を取得できるが、利用者を削除できない", async () => {
    const admin = await signInAsNewUser();
    await env.DB.prepare("UPDATE user SET role = 'appAdmin' WHERE id = ?").bind(admin.userId).run();
    const target = await signInAsNewUser();

    const list = await admin.browser.fetch("/api/auth/admin/list-users");
    const removal = await admin.browser.postJson("/api/auth/admin/remove-user", {
      userId: target.userId,
    });

    expect(list.status).toBe(200);
    const { users } = await list.json<{ users: { id: string }[] }>();
    expect(users.map((user) => user.id)).toEqual(
      expect.arrayContaining([admin.userId, target.userId]),
    );
    expect(removal.status).toBe(403);
    const remaining = await env.DB.prepare("SELECT id FROM user WHERE id = ?")
      .bind(target.userId)
      .first();
    expect(remaining).toEqual({ id: target.userId });
  });

  it("一般の利用者は利用者の一覧を取得できない", async () => {
    const user = await signInAsNewUser();

    const response = await user.browser.fetch("/api/auth/admin/list-users");

    expect(response.status).toBe(403);
  });
});

// --------------------------------------------------

/**
 * 新しいブラウザで、新しいGoogleアカウントの本人としてログインする。
 */
async function signInAsNewUser(): Promise<{ browser: TestBrowser; userId: string }> {
  const browser = createTestBrowser();
  const login = googleLogin();
  await signInWith(browser, login);
  return { browser, userId: await findLoginOwnerId(login) };
}
