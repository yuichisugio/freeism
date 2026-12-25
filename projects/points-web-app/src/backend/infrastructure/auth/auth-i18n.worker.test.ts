import { describe, expect, it } from "vite-plus/test";

import { APP_ORIGIN, createTestBrowser } from "../../test/support/test-browser";

/**
 * 対応していない認証元でログインを始め、Better Authのエラーの応答を返す。
 */
function signInWithUnknownProvider(acceptLanguage: string): Promise<Response> {
  return createTestBrowser().fetch("/api/auth/sign-in/social", {
    method: "POST",
    headers: { "content-type": "application/json", "accept-language": acceptLanguage },
    body: JSON.stringify({ provider: "unknown-provider", callbackURL: "/" }),
  });
}

/**
 * Better Authのエラーの翻訳と、認証元から戻った後の失敗の移動先を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 */
describe("Better Authのエラー", () => {
  it("Accept-Language: ja では、エラーコードを保ったまま日本語のメッセージを返す", async () => {
    const japanese = await signInWithUnknownProvider("ja");
    const english = await signInWithUnknownProvider("en");

    const japaneseBody = await japanese.json<{ code: string; message: string }>();
    const englishBody = await english.json<{ code: string; message: string }>();
    expect(japanese.status).toBe(english.status);
    expect(japaneseBody.code).toBe(englishBody.code);
    expect(japaneseBody.message).not.toBe(englishBody.message);
    expect(japaneseBody.message).toMatch(/[ぁ-んァ-ヶ一-龠]/);
  });

  it("認証元から戻った要求の失敗は、Pointsの認証エラー画面へ移す", async () => {
    const response = await createTestBrowser().fetch(
      "/api/auth/callback/google?code=unknown&state=unknown",
    );

    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("location")!, APP_ORIGIN);
    expect(location.pathname).toBe("/auth/error");
    expect(location.searchParams.get("error")).toEqual(expect.any(String));
  });
});
