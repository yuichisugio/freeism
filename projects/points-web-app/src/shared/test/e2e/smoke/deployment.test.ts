import { expect, expectPageWithAssets, readSmokeTarget, test } from "../../support/smoke-fixtures";

/**
 * 配信後の画面・静的ファイル・APIの応答を、ブラウザを使わずに確かめる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#実環境での確認
 */
const target = readSmokeTarget();

test.describe("認証メタデータとAPI", () => {
  test("認可サーバーのメタデータのissuerを、配信先のoriginにする", async ({ anonymousRequest }) => {
    const response = await anonymousRequest.get("/.well-known/oauth-authorization-server");

    expect(response.status()).toBe(200);
    expect((await response.json()) as { issuer: string }).toMatchObject({
      issuer: target.origin,
    });
  });

  test("Better Authの公開鍵を公開する", async ({ anonymousRequest }) => {
    const response = await anonymousRequest.get("/api/auth/jwks");

    expect(response.status()).toBe(200);
    expect(((await response.json()) as { keys: unknown[] }).keys.length).toBeGreaterThan(0);
  });

  test("公開のAPIは、ログインせずに200のJSONを返す", async ({ anonymousRequest }) => {
    const response = await anonymousRequest.fetch("/api/v1/search", { method: "QUERY", data: {} });

    expect(response.status()).toBe(200);
    expect((await response.json()) as { data: unknown[] }).toHaveProperty("data");
  });

  test("ログインが必要なAPIは、BASIC認証を求めずに401のproblem+jsonを返す", async ({
    anonymousRequest,
  }) => {
    const response = await anonymousRequest.fetch("/api/v1/me/point-balances", {
      method: "QUERY",
      data: {},
    });

    expect(response.status()).toBe(401);
    expect(response.headers()["content-type"]).toContain("application/problem+json");
    expect(response.headers()["www-authenticate"]).not.toMatch(/^Basic/i);
    expect((await response.json()) as { code: string }).toMatchObject({
      code: "AUTHENTICATION_REQUIRED",
    });
  });
});

test.describe("BASIC認証付きの環境の画面と静的ファイル", () => {
  test.skip(!target.usesBasicAuth, "BASIC認証はstagingとPRプレビューだけに掛かる");

  for (const path of ["/", "/terms", "/openapi.json"]) {
    test(`資格情報のない${path}の要求に、401と認証要求ヘッダーを返す`, async ({
      anonymousRequest,
    }) => {
      const response = await anonymousRequest.get(path);

      expect(response.status()).toBe(401);
      expect(response.headers()["www-authenticate"]).toMatch(/^Basic/i);
    });
  }

  test("資格情報があれば、画面と静的ファイルをCSPを付けて返す", async ({
    credentialedRequest,
    httpCredentials,
  }) => {
    test.skip(httpCredentials === undefined, "BASIC認証の資格情報が渡されていない");

    await expectPageWithAssets(credentialedRequest, "/");
    await expectPageWithAssets(credentialedRequest, "/terms");
  });
});

test.describe("本番の画面と静的ファイル", () => {
  test.skip(target.usesBasicAuth, "本番だけ、資格情報なしで画面を返す");

  test("SPAの画面と静的生成ページを、JavaScript・CSSとCSPを付けて返す", async ({
    anonymousRequest,
  }) => {
    await expectPageWithAssets(anonymousRequest, "/");
    await expectPageWithAssets(anonymousRequest, "/terms");
  });
});
