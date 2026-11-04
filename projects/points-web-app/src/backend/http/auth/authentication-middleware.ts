import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { METHOD_NAME_ALL } from "hono/router";
import { TrieRouter } from "hono/router/trie-router";

import { findSessionUser, type SessionUser } from "../../infrastructure/auth/session-user";
import type { V1Env } from "../api-env";
import { ProblemError } from "../problem-details";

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
 * OAuthクライアントの管理と、退会と再開が対象で、どのメソッドも含める。
 * `/api/v1/oauth-clients/*`は、`/api/v1/oauth-clients`にも一致する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 */
const COOKIE_SESSION_ONLY_PATHS = [
  "/api/v1/oauth-clients/*",
  "/api/v1/me/closure",
  "/api/v1/me/closure/preview",
  "/api/v1/me/reopening",
  "/api/v1/me/reopening/preview",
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
 * Cookieセッションがあれば本人を確かめ、`c.var.sessionUser`へ渡す。
 * 公開の取得では任意の本人認証として使い、本人がいなくても拒否しない。
 * @see ./api-authentication.worker.test.ts
 */
export const authenticate = createMiddleware<V1Env>(async function authenticate(c, next) {
  c.set("sessionUser", await findSessionUser(c.env, c.req.raw.headers));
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

// --------------------------------------------------

/**
 * メソッドと経路の組の一覧から、要求が一致するかを判定する関数を作る。
 */
function createRouteMatcher(routes: readonly (readonly [string, string])[]) {
  const router = new TrieRouter<true>();
  for (const [method, path] of routes) router.add(method, path, true);
  return (c: Context): boolean => router.match(c.req.method, c.req.path)[0].length > 0;
}
