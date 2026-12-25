import { env } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";

import { registerOAuthClient } from "../../test/support/oauth-clients";
import { signInAsAppAdmin, signInAsNewUser } from "../../test/support/oauth-login";

/**
 * Points独自APIへ置き換えた標準の経路（OAuthクライアントの管理とセッションのJWTを含む）の無効化と、Adminプラグインの権限を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#better-auth共通設定
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
describe("Points独自APIへ置き換えた標準の経路", () => {
  it.each([
    ["/api/auth/update-user", { name: "変更した名前" }],
    ["/api/auth/organization/create", { name: "評価軸", slug: "evaluation-criterion-test" }],
  ])("ログイン中でも %s は 404 にする", async (path, body) => {
    const { browser } = await signInAsNewUser();

    const response = await browser.postJson(path, body);

    expect(response.status).toBe(404);
  });

  it.each([
    ["GET", "/api/auth/token"],
    ["POST", "/api/auth/oauth2/create-client"],
    ["GET", "/api/auth/oauth2/get-client?client_id={clientId}"],
    ["GET", "/api/auth/oauth2/get-clients"],
    ["POST", "/api/auth/oauth2/update-client"],
    ["POST", "/api/auth/oauth2/client/rotate-secret"],
    ["POST", "/api/auth/oauth2/delete-client"],
    ["GET", "/api/auth/oauth2/public-client?client_id={clientId}"],
  ])("ログイン中でも %s %s は 404 にする", async (method, path) => {
    const { browser } = await signInAsNewUser();
    const { clientId } = await registerOAuthClient(browser);
    const target = path.replace("{clientId}", clientId);

    const response =
      method === "GET"
        ? await browser.fetch(target)
        : await browser.postJson(target, { client_id: clientId });

    expect(response.status).toBe(404);
  });
});

describe("Adminプラグインの権限", () => {
  it("appAdminは全体管理者の一覧を取得できるが、利用者を削除できない", async () => {
    const admin = await signInAsAppAdmin();
    const target = await signInAsNewUser();

    const list = await admin.browser.fetch(
      "/api/auth/admin/list-users?filterField=role&filterValue=appAdmin",
    );
    const removal = await admin.browser.postJson("/api/auth/admin/remove-user", {
      userId: target.userId,
    });

    expect(list.status).toBe(200);
    const { users } = await list.json<{ users: { id: string }[] }>();
    expect(users.map((user) => user.id)).toEqual([admin.userId]);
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
