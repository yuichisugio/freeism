import { requestToResourceInput } from "better-auth/oauth2";
import type { Context, MiddlewareHandler } from "hono";
import { createMiddleware } from "hono/factory";
import { METHOD_NAME_ALL } from "hono/router";
import { TrieRouter } from "hono/router/trie-router";

import {
  InvalidAccessTokenError,
  isDpopAuthorization,
  rejectedAccessTokenError,
  verifyPointsAccessToken,
} from "../../infrastructure/auth/oauth-access-token";
import type { PointsScope } from "../../../shared/utils/oauth-scopes";
import {
  type CookieSessionUser,
  findAccessTokenOwner,
  findSessionUser,
  type OAuthSessionUser,
  type SessionUser,
} from "../../infrastructure/auth/session-user";
import type { V1Env } from "../api-env";
import {
  COOKIE_SESSION_SECURITY,
  documentMiddleware,
  OPTIONAL_READ_SECURITY,
  problemResponses,
  scopeSecurity,
} from "../openapi";
import { ProblemError } from "../problem-details";

/**
 * 本人認証を求める経路の、認証の失敗の応答。
 * 本人認証がない要求と、無効なAccess Tokenを付けた要求を401で拒否する。
 */
const AUTHENTICATION_PROBLEMS = problemResponses({
  401: "Authentication required or invalid access token",
});

/**
 * 本人認証を省略できる公開の取得。
 * 同じ経路の管理用・本人用の更新・削除と区別するため、メソッドと経路の組で定める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#管理操作の認証権限
 */
const PUBLIC_READ_ROUTES = [
  ["QUERY", "/api/v1/search"],
  ["QUERY", "/api/v1/users/:userId"],
  ["QUERY", "/api/v1/users/:userId/history"],
  ["GET", "/api/v1/users/:userId/points/:evaluationCriterionId/badge"],
  ["QUERY", "/api/v1/evaluation-criteria/:evaluationCriterionId"],
  ["QUERY", "/api/v1/evaluation-criteria/:evaluationCriterionId/exchange-rates"],
  ["QUERY", "/api/v1/point-packages/:pointPackageId"],
] as const;

/**
 * 要求が、本人認証を省略できる公開の取得かを判定する。
 * `except()`の除外の条件は同期関数にする必要があるため、Promiseを返さない。
 */
export const isPublicRead = createRouteMatcher(PUBLIC_READ_ROUTES);

/**
 * 退会済み（`CLOSED`）の本人も呼べる、再開の確認と確定。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会と再開のapi
 */
const ACCOUNT_REOPENING_ROUTES = [
  ["QUERY", "/api/v1/me/reopening/preview"],
  ["POST", "/api/v1/me/reopening"],
] as const;

/**
 * 要求が、退会済みの本人も呼べる再開の確認・確定かを判定する。
 */
export const isAccountReopening = createRouteMatcher(ACCOUNT_REOPENING_ROUTES);

/**
 * Cookieセッションだけで受け付け、OAuth認証では受け付けない経路。
 * OAuthクライアントの管理、同意画面の表示前の確認、退会と再開が対象で、どのメソッドも含める。
 * `/api/v1/oauth-clients/*`は、`/api/v1/oauth-clients`にも一致する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 */
const COOKIE_SESSION_ONLY_PATHS = [
  "/api/v1/oauth-clients/*",
  "/api/v1/me/closure",
  "/api/v1/me/closure/preview",
  "/api/v1/me/reopening",
  "/api/v1/me/reopening/preview",
  "/api/v1/me/oauth-consent/preview",
] as const;

/**
 * 要求先が、Cookieセッションだけで受け付ける経路かを判定する。
 */
const isCookieSessionOnly = createRouteMatcher(
  COOKIE_SESSION_ONLY_PATHS.map((path) => [METHOD_NAME_ALL, path] as const),
);

/**
 * 401の`WWW-Authenticate`で示す認証方式のチャレンジ。
 * OAuth認証を受け付ける経路はDPoP proofの署名方式を、Cookieセッションだけの経路はCookieを示す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#http状態コード
 */
const DPOP_CHALLENGE = 'DPoP algs="EdDSA"';
const COOKIE_CHALLENGE = 'Cookie realm="Points"';

/**
 * 要求が、DPoP方式のAccess TokenによるOAuth認証かを判定する。
 * 本人認証の方式の分岐と、`csrf()`の除外の条件に同じ判定を使う。
 * `except()`の除外の条件は同期関数にする必要があるため、Promiseを返さない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#cookiecsrforigin
 */
export function isDpopRequest(c: Context): boolean {
  return isDpopAuthorization(c.req.header("authorization"));
}

/**
 * 本人を確かめ、`c.var.sessionUser`へ渡す。
 * `Authorization: DPoP`があればOAuth認証だけ、なければCookieセッションだけで確かめ、2つを混ぜない。
 * 公開の取得では任意の本人認証として使い、本人がいなくても拒否しない。
 * 無効なAccess Tokenは、公開の取得でも拒否する。
 * @see ./api-authentication.worker.test.ts
 * @see ./oauth-authentication.worker.test.ts
 */
export const authenticate = createMiddleware<V1Env>(async function authenticate(c, next) {
  c.set(
    "sessionUser",
    isDpopRequest(c)
      ? await authenticateAccessToken(c)
      : await findSessionUser(c.env, c.req.raw.headers),
  );
  await next();
});

/**
 * 本人認証がない要求を`401 AUTHENTICATION_REQUIRED`で拒否する。
 * 要求先で使える認証方式のチャレンジを`WWW-Authenticate`で示す。
 * @see ./api-authentication.worker.test.ts
 */
export const requireSessionUser = createMiddleware<V1Env>(
  async function requireSessionUser(c, next) {
    if (c.var.sessionUser === null) {
      throw new ProblemError("AUTHENTICATION_REQUIRED", {
        headers: { "WWW-Authenticate": isCookieSessionOnly(c) ? COOKIE_CHALLENGE : DPOP_CHALLENGE },
      });
    }
    await next();
  },
);

/**
 * 退会済み（`CLOSED`）の本人の要求を`403 ACCOUNT_CLOSED`で拒否する。
 * 再開の確認と確定には掛けない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会と再開のapi
 */
export const rejectClosedAccount = createMiddleware<V1Env>(
  async function rejectClosedAccount(c, next) {
    if (c.var.sessionUser?.pointsStatus === "CLOSED") throw new ProblemError("ACCOUNT_CLOSED");
    await next();
  },
);

/**
 * 本人認証を求める経路で、確かめた本人を返す。
 * `requireSessionUser`を通過した経路だけで使う。
 */
export function sessionUserOf<E extends V1Env>(c: Context<E>): SessionUser {
  // `requireSessionUser`が本人のいない要求を拒否するため、必ず本人がいる。
  return c.var.sessionUser!;
}

/**
 * Cookieセッションだけで受け付ける経路で、確かめた本人を返す。
 * `requireCookieSession`を付けた経路だけで使う。
 */
export function cookieSessionUserOf<E extends V1Env>(c: Context<E>): CookieSessionUser {
  // `requireCookieSession`がCookieセッションでない要求を拒否するため、必ずCookieセッションの本人がいる。
  return c.var.sessionUser as CookieSessionUser;
}

// --------------------------------------------------

/**
 * 経路に必要な業務scopeを確かめるミドルウェアを作る。
 * Cookieセッションは通し、OAuth認証は、Tokenと同意の両方にscopeがなければ`403 INSUFFICIENT_SCOPE`で拒否する。
 * 本文の検証より前に掛ける。
 * `inspectRoutes()`で付け忘れを確かめられるよう、ミドルウェアの名前を`requireScope(scope)`にする。
 * OpenAPIには、そのscopeのOAuth認証かCookieセッションをsecurity要件として出し、認証の失敗の401を出す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 * @see ./route-scopes.worker.test.ts
 */
export function requireScope(scope: PointsScope): MiddlewareHandler<V1Env> {
  const middleware = createMiddleware<V1Env>(async (c, next) => {
    assertScopes(c, scope);
    await next();
  });
  Object.defineProperty(middleware, "name", { value: `requireScope(${scope})` });
  return documentMiddleware(middleware, {
    security: scopeSecurity(scope),
    responses: AUTHENTICATION_PROBLEMS,
  });
}

/**
 * 公開の取得の任意の本人認証で、OAuth認証に`points:read`がなければ、本人なしとして公開情報だけを返させる。
 * OpenAPIには、認証なし・`points:read`のOAuth認証・Cookieセッションのどれでもよいsecurity要件を出す。
 * 無効なAccess Tokenの401と、退会済みの本人の要求を拒否する`403 ACCOUNT_CLOSED`も出す。
 * @see ./route-scopes.worker.test.ts
 */
export const optionalReadScope = documentMiddleware(
  createMiddleware<V1Env>(async function optionalReadScope(c, next) {
    const user = c.var.sessionUser;
    if (user !== null && !grantsScopes(user, ["points:read"])) c.set("sessionUser", null);
    await next();
  }),
  {
    security: OPTIONAL_READ_SECURITY,
    responses: problemResponses({ 401: "Invalid access token", 403: "Account closed" }),
  },
);

/**
 * Cookieセッションだけで受け付ける経路で、OAuth認証の要求を`401 AUTHENTICATION_REQUIRED`とCookieのチャレンジで拒否する。
 * OpenAPIには、Cookieセッションだけのsecurity要件と、認証の失敗の401を出す。
 * @see ./route-scopes.worker.test.ts
 */
export const requireCookieSession = documentMiddleware(
  createMiddleware<V1Env>(async function requireCookieSession(c, next) {
    if (c.var.sessionUser?.authMethod !== "COOKIE") {
      throw new ProblemError("AUTHENTICATION_REQUIRED", {
        headers: { "WWW-Authenticate": COOKIE_CHALLENGE },
      });
    }
    await next();
  }),
  { security: COOKIE_SESSION_SECURITY, responses: AUTHENTICATION_PROBLEMS },
);

/**
 * 本文の内容で必要なscopeが決まる経路で、本文の検証のあとにscopeを確かめる。
 * Cookieセッションは通し、OAuth認証にscopeが足りなければ`403 INSUFFICIENT_SCOPE`を投げる。
 * @see ./route-scopes.worker.test.ts
 */
export function assertScopes<E extends V1Env>(c: Context<E>, ...scopes: PointsScope[]): void {
  if (!hasScopes(c, ...scopes)) throw new ProblemError("INSUFFICIENT_SCOPE");
}

/**
 * 要求の本人認証が、指定したscopeの操作を許すかを返す。
 * Cookieセッションは常に許し、OAuth認証はTokenと同意の両方にすべてのscopeがある場合だけ許す。
 */
export function hasScopes<E extends V1Env>(c: Context<E>, ...scopes: PointsScope[]): boolean {
  return grantsScopes(sessionUserOf(c), scopes);
}

// --------------------------------------------------

/**
 * DPoPのAccess Tokenを検証し、本人の今の状態とそのクライアントへの同意を確かめて、OAuth認証の本人を返す。
 * 検査はToken、本人（退会済みは`403 ACCOUNT_CLOSED`、ログイン停止中は`401`）、同意の順とし、同意がなければ`401`とする。
 * Tokenと本人の失敗の401は、標準の資源サーバーのチャレンジを返す。
 * 本人のscopeは、Tokenのscopeと同意のscopeの両方にあるものとする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#access-tokenとresource-apiの検証
 */
async function authenticateAccessToken(c: Context<V1Env>): Promise<OAuthSessionUser> {
  try {
    const token = await verifyPointsAccessToken(c.env, requestToResourceInput(c.req.raw));
    const owner = await findAccessTokenOwner(c.env, token);
    if (owner.banned) throw rejectedAccessTokenError(c.env.APP_ORIGIN, "user is banned");
    if (owner.pointsStatus === "CLOSED") throw new ProblemError("ACCOUNT_CLOSED");
    const consentScopes = owner.consentScopes;
    if (consentScopes === null) throw rejectedAccessTokenError(c.env.APP_ORIGIN, "no consent");
    return {
      authMethod: "OAUTH",
      id: token.userId,
      pointsStatus: owner.pointsStatus,
      clientId: token.clientId,
      scopes: token.scopes.filter((scope) => consentScopes.includes(scope)),
    };
  } catch (error) {
    if (!(error instanceof InvalidAccessTokenError)) throw error;
    throw new ProblemError("INVALID_ACCESS_TOKEN", {
      headers: { "WWW-Authenticate": error.challenge },
    });
  }
}

/**
 * 本人認証が、指定したscopeの操作をすべて許すかを返す。
 */
function grantsScopes(user: SessionUser, scopes: readonly string[]): boolean {
  if (user.authMethod === "COOKIE") return true;
  return scopes.every((scope) => user.scopes.includes(scope));
}

/**
 * メソッドと経路の組の一覧から、要求が一致するかを判定する関数を作る。
 */
function createRouteMatcher(routes: readonly (readonly [string, string])[]) {
  const router = new TrieRouter<true>();
  for (const [method, path] of routes) router.add(method, path, true);
  return (c: Context): boolean => router.match(c.req.method, c.req.path)[0].length > 0;
}
