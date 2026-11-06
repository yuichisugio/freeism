import { describe, expect, it } from "vite-plus/test";

import { parseOAuthConsentRequest } from "./oauth-consent-request";

/**
 * 署名を確かめた認可要求のクエリを作る。
 */
function consentQuery(values: Record<string, string>): string {
  return new URLSearchParams({
    response_type: "code",
    client_id: "client-1",
    redirect_uri: "https://client.example.com/callback?from=points",
    scope: "openid",
    exp: "1700000000",
    sig: "signature",
    ...values,
  }).toString();
}

/**
 * 同意画面に表示する、認可要求の内容の読み取りを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#同意と連携の開始
 */
describe("同意画面の認可要求", () => {
  it("Client ID・戻り先のorigin・要求されたscopeを、要求の順に返す", () => {
    expect(
      parseOAuthConsentRequest(consentQuery({ scope: "openid points:edit offline_access" })),
    ).toEqual({
      clientId: "client-1",
      redirectOrigin: "https://client.example.com",
      scopes: ["openid", "points:edit", "offline_access"],
      providesDisplayName: false,
    });
  });

  it("profileを要求すれば、表示名を提供する", () => {
    expect(
      parseOAuthConsentRequest(consentQuery({ scope: "openid profile" })).providesDisplayName,
    ).toBe(true);
  });

  it("claimsのUserInfoで表示名を求めれば、profileがなくても表示名を提供する", () => {
    const query = consentQuery({ claims: JSON.stringify({ userinfo: { name: null } }) });

    expect(parseOAuthConsentRequest(query).providesDisplayName).toBe(true);
  });

  it("claimsのUserInfoで表示名から作る名と姓だけを求めても、表示名を提供する", () => {
    const query = consentQuery({
      claims: JSON.stringify({ userinfo: { given_name: null, family_name: null } }),
    });

    expect(parseOAuthConsentRequest(query).providesDisplayName).toBe(true);
  });

  it("claimsでID Tokenだけに表示名を求めても、UserInfoの表示名の提供とはしない", () => {
    const query = consentQuery({ claims: JSON.stringify({ id_token: { name: null } }) });

    expect(parseOAuthConsentRequest(query).providesDisplayName).toBe(false);
  });

  it("ローカル開発用のHTTPの戻り先は、ポートを含むoriginを返す", () => {
    const query = consentQuery({ redirect_uri: "http://localhost:3001/callback" });

    expect(parseOAuthConsentRequest(query).redirectOrigin).toBe("http://localhost:3001");
  });
});
