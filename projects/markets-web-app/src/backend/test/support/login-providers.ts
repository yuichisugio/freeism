import { setupNetwork } from "@msw/cloudflare";
import { UnsecuredJWT } from "jose";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll } from "vite-plus/test";

/** 認証元が返す本人情報。 */
interface ProviderIdentity {
  /** 認証元の不変のアカウントID。GitHubでは数字だけの文字列とする。 */
  accountId: string;
  email: string;
  name: string;
}

/**
 * 外部への通信をMSWで置き換え、テストファイルの間だけ有効にする。
 * テストごとの応答は`network.use()`で加え、テストの終わりに消える。
 */
export function useMockNetwork() {
  const network = setupNetwork();
  beforeAll(() => network.enable());
  afterEach(() => network.resetHandlers());
  afterAll(() => network.disable());
  return network;
}

/**
 * Googleの、トークンの応答を置き換える。
 * 保存しないことを確かめられるように、Refresh Tokenと個人情報も返す。
 */
export function mockGoogle({ accountId, email, name }: ProviderIdentity) {
  const idToken = new UnsecuredJWT({
    sub: accountId,
    email,
    email_verified: true,
    name,
    picture: "https://images.example.com/google.png",
  })
    .setIssuer("https://accounts.google.com")
    .setIssuedAt()
    .setExpirationTime("1h")
    .encode();
  return [
    http.post("https://oauth2.googleapis.com/token", () =>
      HttpResponse.json({
        access_token: "google-access-token",
        refresh_token: "google-refresh-token",
        id_token: idToken,
        token_type: "Bearer",
        expires_in: 3600,
        scope: "openid email profile",
      }),
    ),
  ];
}

/** GitHubの、トークンと本人情報の応答を置き換える。 */
export function mockGitHub({ accountId, email, name }: ProviderIdentity) {
  return [
    http.post("https://github.com/login/oauth/access_token", () =>
      HttpResponse.json({
        access_token: "github-access-token",
        token_type: "bearer",
        scope: "read:user,user:email",
      }),
    ),
    http.get("https://api.github.com/user", () =>
      HttpResponse.json({
        id: Number(accountId),
        login: name,
        name,
        email,
        avatar_url: "https://images.example.com/github.png",
      }),
    ),
    http.get("https://api.github.com/user/emails", () =>
      HttpResponse.json([{ email, primary: true, verified: true }]),
    ),
  ];
}
