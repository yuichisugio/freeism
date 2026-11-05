import { describe, expect, it } from "vite-plus/test";

import { signInAsClosedUser, signInAsNewUser } from "../../test/support/oauth-login";
import { createTestBrowser } from "../../test/support/test-browser";

/**
 * Points独自APIの、既定の本人認証・認証方式のチャレンジ・公開の取得の例外・退会済みの本人の拒否・要求元の検査を確かめる。
 * 未作成の経路への要求の404で、認証を通過したことを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#管理操作の認証権限
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#http状態コード
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#cookiecsrforigin
 */
describe("Points独自APIの本人認証", () => {
  it("未ログインの要求は、401 AUTHENTICATION_REQUIRED とDPoPのチャレンジを返す", async () => {
    const response = await createTestBrowser().fetch("/api/v1/me/settings");

    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe('DPoP algs="EdDSA"');
    expect(await response.json()).toMatchObject({ code: "AUTHENTICATION_REQUIRED" });
  });

  it.each([
    ["退会", "POST", "/api/v1/me/closure"],
    ["OAuthクライアントの更新", "PATCH", "/api/v1/oauth-clients/client-1"],
  ])(
    "Cookieセッションだけで受け付ける%sの未ログインの要求は、Cookieのチャレンジを返す",
    async (_, method, path) => {
      const response = await createTestBrowser().fetch(path, {
        method,
        headers: { "content-type": "application/json" },
        body: "{}",
      });

      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toBe('Cookie realm="Points"');
    },
  );

  it("公開の取得は、未ログインでも本人認証を求めない", async () => {
    const response = await createTestBrowser().fetch("/api/v1/evaluation-criteria/criterion-1", {
      method: "QUERY",
      headers: { "content-type": "application/json" },
      body: "{}",
    });

    expect(response.status).toBe(404);
  });

  it("公開の取得と同じ経路でも、ほかのメソッドは本人認証を求める", async () => {
    const response = await createTestBrowser().fetch("/api/v1/evaluation-criteria/criterion-1", {
      method: "DELETE",
    });

    expect(response.status).toBe(401);
  });

  it("ログイン中の本人は、本人認証を通過する", async () => {
    const { browser } = await signInAsNewUser();

    const response = await browser.fetch("/api/v1/me/settings");

    expect(response.status).toBe(404);
  });

  it.each([
    ["本人用の取得", "/api/v1/me/settings", "GET"],
    ["公開の取得", "/api/v1/evaluation-criteria/criterion-1", "QUERY"],
  ])("退会済みの本人の%sは、403 ACCOUNT_CLOSED で拒否する", async (_, path, method) => {
    const { browser } = await signInAsClosedUser();

    const response = await browser.fetch(path, {
      method,
      ...(method === "QUERY"
        ? { headers: { "content-type": "application/json" }, body: "{}" }
        : {}),
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "ACCOUNT_CLOSED" });
  });
});

describe("Points独自APIの要求元の検査", () => {
  it.each([
    ["他サイトのorigin", { origin: "https://attacker.example" }],
    [
      "他サイトのSec-Fetch-Site",
      { origin: "https://attacker.example", "sec-fetch-site": "cross-site" },
    ],
  ])("%sからのフォーム形式の要求は、403 REQUEST_ORIGIN_REJECTED で拒否する", async (_, headers) => {
    const { browser } = await signInAsNewUser();

    const response = await browser.fetch("/api/v1/me/transfers", {
      method: "POST",
      headers: { ...headers, "content-type": "text/plain" },
      body: "{}",
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "REQUEST_ORIGIN_REJECTED" });
  });

  it("同じoriginからのフォーム形式の要求は、要求元の検査を通過する", async () => {
    const { browser } = await signInAsNewUser();

    const response = await browser.fetch("/api/v1/me/transfers", {
      method: "POST",
      headers: { "content-type": "text/plain", "sec-fetch-site": "same-origin" },
      body: "{}",
    });

    // 要求元の検査を通過した後に、経路の本文の検査がJSONでない本文を拒否する。
    expect(response.status).toBe(415);
    expect(await response.json()).toMatchObject({ code: "CONTENT_TYPE_UNSUPPORTED" });
  });
});
