import { describe, expect, it } from "vite-plus/test";

import { applicationTypeOf, isAllowedRedirectUri } from "./oauth-client";

/**
 * リダイレクトURLの規則と、`application_type`の求め方を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 */
describe("リダイレクトURLの規則", () => {
  it.each([
    "https://client.example.com/callback",
    "https://client.example.com:8443/callback?from=points",
    "http://localhost/callback",
    "http://localhost:3000/callback",
    "http://127.0.0.1:8080/callback",
    "http://[::1]/callback",
  ])("%s は受け付ける", (uri) => {
    expect(isAllowedRedirectUri(uri)).toBe(true);
  });

  it.each([
    ["HTTPSのlocalhost", "https://localhost/callback"],
    ["HTTPSの127.0.0.0/8", "https://127.1.2.3/callback"],
    ["HTTPSの[::1]", "https://[::1]/callback"],
    ["loopbackでないHTTP", "http://client.example.com/callback"],
    ["127.0.0.1以外のHTTPの127.0.0.0/8", "http://127.0.0.2/callback"],
    ["独自スキーム", "com.example.app:/callback"],
    ["fragment", "https://client.example.com/callback#done"],
    ["空のfragment", "https://client.example.com/callback#"],
    ["認証情報", "https://user:secret@client.example.com/callback"],
    ["URLでない文字列", "callback"],
  ])("%s（%s）は拒否する", (_, uri) => {
    expect(isAllowedRedirectUri(uri)).toBe(false);
  });
});

describe("application_type", () => {
  it("ローカル開発用のHTTPのURLを含めばnative、HTTPSだけならwebとする", () => {
    expect(applicationTypeOf(["https://client.example.com/callback"])).toBe("web");
    expect(
      applicationTypeOf(["https://client.example.com/callback", "http://127.0.0.1:3000/callback"]),
    ).toBe("native");
    expect(applicationTypeOf(["http://[::1]/callback"])).toBe("native");
  });
});
