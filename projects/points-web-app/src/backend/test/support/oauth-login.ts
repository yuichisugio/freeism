import { env } from "cloudflare:workers";
import { HttpResponse, http } from "msw";

import {
  githubProfileFactory,
  googleProfileFactory,
  type GitHubTestProfile,
  type GoogleTestProfile,
} from "../fixtures/oauth-profiles";
import { outboundNetwork } from "./outbound-network";
import { createTestBrowser, type TestBrowser, type TestWorker } from "./test-browser";
import { updateUserRow } from "./user-rows";

/**
 * 認証元の画面で本人が選ぶGoogleのアカウント。
 */
export interface GoogleLogin {
  provider: "google";
  profile: GoogleTestProfile;
}

/**
 * 認証元の画面で本人が選ぶGitHubのアカウント。
 */
export interface GitHubLogin {
  provider: "github";
  profile: GitHubTestProfile;
}

/**
 * 認証元の画面で本人が選ぶGoogle・GitHubのアカウント。
 */
export type TestLogin = GoogleLogin | GitHubLogin;

/**
 * Googleのアカウントを作る。
 */
export function googleLogin(profile: Partial<GoogleTestProfile> = {}): GoogleLogin {
  return { provider: "google", profile: googleProfileFactory.build(profile) };
}

/**
 * GitHubのアカウントを作る。
 */
export function githubLogin(profile: Partial<GitHubTestProfile> = {}): GitHubLogin {
  return { provider: "github", profile: githubProfileFactory.build(profile) };
}

/**
 * Googleの`sub`、GitHubの数値のアカウントIDを、標準Accountの`account_id`の文字列で返す。
 */
function accountIdOf(login: TestLogin): string {
  return login.provider === "google" ? login.profile.sub : String(login.profile.id);
}

/**
 * Google・GitHubでログインし、認証元からPointsのcallbackへ戻った応答を返す。
 * ログイン済みのブラウザでは、アカウントの追加になる。
 * `oauthQuery`は、OAuth Providerのログイン画面からのログインで、画面の標準のクライアントが付ける署名付きのクエリとする。
 */
export async function signInWith(
  browser: TestBrowser,
  login: TestLogin,
  { oauthQuery }: { oauthQuery?: string } = {},
): Promise<Response> {
  const start = await browser.postJson("/api/auth/sign-in/social", {
    provider: login.provider,
    callbackURL: "/",
    oauth_query: oauthQuery,
  });
  return returnFromProvider(browser, start, login);
}

/**
 * 新しいブラウザで、新しいGoogleアカウントの本人としてログインする。
 * 送り先を指定しない場合は、テスト用の入口`worker-entry.ts`へ送る。
 */
export async function signInAsNewUser(
  worker?: TestWorker,
): Promise<{ browser: TestBrowser; userId: string }> {
  const browser = createTestBrowser(worker);
  const login = googleLogin();
  await signInWith(browser, login);
  return { browser, userId: await findLoginOwnerId(login) };
}

/**
 * 新しいブラウザでログインし、その本人を退会済み（`CLOSED`）にする。
 */
export async function signInAsClosedUser(): Promise<{ browser: TestBrowser; userId: string }> {
  const user = await signInAsNewUser();
  await updateUserRow(user.userId, { pointsStatus: "CLOSED" });
  return user;
}

/**
 * 新しいブラウザでログインし、その本人を全体管理者（`appAdmin`）にする。
 * 初期の`appAdmin`と同じく、D1を直接更新して登録する。
 */
export async function signInAsAppAdmin(): Promise<{ browser: TestBrowser; userId: string }> {
  const user = await signInAsNewUser();
  await updateUserRow(user.userId, { role: "appAdmin" });
  return user;
}

/**
 * ログイン中の本人へGoogle・GitHubを明示連携し、認証元からPointsのcallbackへ戻った応答を返す。
 */
export async function linkLoginAccount(browser: TestBrowser, login: TestLogin): Promise<Response> {
  const start = await browser.postJson("/api/auth/link-social", {
    provider: login.provider,
    callbackURL: "/",
  });
  return returnFromProvider(browser, start, login);
}

/**
 * 標準のmulti-sessionで、同じブラウザでログイン済みの本人へ切り替える。
 */
export async function switchActiveSession(browser: TestBrowser, userId: string): Promise<void> {
  const sessions = await (
    await browser.fetch("/api/auth/multi-session/list-device-sessions")
  ).json<{ session: { token: string }; user: { id: string } }[]>();
  const sessionToken = sessions.find(({ user }) => user.id === userId)!.session.token;
  await browser.postJson("/api/auth/multi-session/set-active", { sessionToken });
}

/**
 * Google・GitHubのアカウントに対応するPointsユーザーのIDを、標準AccountからD1で引く。
 * 対応する本人がいなければ例外にする。
 */
export async function findLoginOwnerId(login: TestLogin): Promise<string> {
  const userId = await env.DB.prepare(
    "SELECT user_id FROM account WHERE provider_id = ? AND account_id = ?",
  )
    .bind(login.provider, accountIdOf(login))
    .first<string>("user_id");
  if (userId === null) throw new Error(`${login.provider}のアカウントに対応する本人がいません`);
  return userId;
}

// --------------------------------------------------

/**
 * 認証の開始で受け取ったstateを付けて、認証元からcallbackへ戻る。
 * 認証元のトークン発行と本人情報の取得は、このcallbackの1回分だけ応答を用意する。
 */
async function returnFromProvider(
  browser: TestBrowser,
  start: Response,
  login: TestLogin,
): Promise<Response> {
  if (!start.ok) throw new Error(`認証を開始できませんでした: ${start.status}`);
  const { url } = await start.json<{ url: string }>();
  const state = new URL(url).searchParams.get("state") ?? "";
  outboundNetwork.use(...providerHandlers(login));
  const query = new URLSearchParams({ code: "test-authorization-code", state });
  // 認証元からcallbackへは、ブラウザの画面の移動で戻る。
  return browser.fetch(`/api/auth/callback/${login.provider}?${query}`, {
    headers: { "sec-fetch-mode": "navigate" },
  });
}

/**
 * Google・GitHubがcallbackの処理中に受ける通信の応答を作る。
 * 保存しないことを確かめるため、リフレッシュトークンと期限も返す。
 */
function providerHandlers(login: TestLogin) {
  if (login.provider === "google") {
    const idToken = createUnsignedIdToken({
      iss: "https://accounts.google.com",
      aud: env.GOOGLE_CLIENT_ID,
      email_verified: true,
      ...login.profile,
    });
    return [
      http.post(
        "https://oauth2.googleapis.com/token",
        () =>
          HttpResponse.json({
            access_token: "google-access-token",
            refresh_token: "google-refresh-token",
            expires_in: 3599,
            refresh_token_expires_in: 604799,
            token_type: "Bearer",
            scope: "openid email profile",
            id_token: idToken,
          }),
        { once: true },
      ),
    ];
  }
  return [
    http.post(
      "https://github.com/login/oauth/access_token",
      () =>
        HttpResponse.json({
          access_token: "github-access-token",
          refresh_token: "github-refresh-token",
          expires_in: 28800,
          refresh_token_expires_in: 15811200,
          token_type: "bearer",
          scope: "read:user,user:email",
        }),
      { once: true },
    ),
    http.get("https://api.github.com/user", () => HttpResponse.json(login.profile), {
      once: true,
    }),
    http.get(
      "https://api.github.com/user/emails",
      () =>
        HttpResponse.json([
          { email: login.profile.email, primary: true, verified: true, visibility: "public" },
        ]),
      { once: true },
    ),
  ];
}

/**
 * GoogleのIDトークンの形をした、署名を検証しないJWTを作る。
 * Better AuthはcallbackでIDトークンの本人情報を読むだけで、署名はトークンを発行したGoogleとの通信で信頼する。
 */
function createUnsignedIdToken(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => {
    const bytes = new TextEncoder().encode(JSON.stringify(value));
    return btoa(String.fromCharCode(...bytes))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
  };
  return `${encode({ alg: "RS256", typ: "JWT" })}.${encode(claims)}.test-signature`;
}
