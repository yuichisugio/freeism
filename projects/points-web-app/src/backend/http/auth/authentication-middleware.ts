import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { TrieRouter } from "hono/router/trie-router";

import { findSessionUser } from "../../infrastructure/auth/session-user";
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

const publicReadRouter = new TrieRouter<true>();
for (const [method, path] of PUBLIC_READ_ROUTES) publicReadRouter.add(method, path, true);

/**
 * 要求が、本人認証を省略できる公開の取得かを判定する。
 * `except()`の除外の条件は同期関数にする必要があるため、Promiseを返さない。
 */
export function isPublicRead(c: Context): boolean {
  return publicReadRouter.match(c.req.method, c.req.path)[0].length > 0;
}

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
 * 認証方式のチャレンジを`WWW-Authenticate`で示す。
 */
export const requireSessionUser = createMiddleware<V1Env>(
  async function requireSessionUser(c, next) {
    if (c.var.sessionUser === null) {
      throw new ProblemError("AUTHENTICATION_REQUIRED", {
        headers: { "WWW-Authenticate": "DPoP" },
      });
    }
    await next();
  },
);

/**
 * 退会済み（`CLOSED`）の本人の要求を`403 ACCOUNT_CLOSED`で拒否する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会と再開のapi
 */
export const rejectClosedAccount = createMiddleware<V1Env>(
  async function rejectClosedAccount(c, next) {
    if (c.var.sessionUser?.pointsStatus === "CLOSED") throw new ProblemError("ACCOUNT_CLOSED");
    await next();
  },
);
