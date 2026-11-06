import type { Context } from "hono";
import { createMiddleware } from "hono/factory";

import { findSessionUser, type SessionUser } from "../../infrastructure/auth/session-user";
import {
  consumeApiRequest,
  type RateLimitActor,
} from "../../infrastructure/ratelimit/api-rate-limiter";
import type { ApiEnv, V1Env } from "../api-env";
import { ProblemError } from "../problem-details";

/**
 * API共通の枠で数える、Better Auth配下の管理・設定操作の経路。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#rate-limit
 */
export const AUTH_MANAGEMENT_PATHS = [
  "/api/auth/admin/*",
  "/api/auth/link-social",
  "/api/auth/unlink-account",
  "/api/auth/oauth2/get-consent",
  "/api/auth/oauth2/get-consents",
  "/api/auth/oauth2/update-consent",
  "/api/auth/oauth2/delete-consent",
];

/**
 * Points独自APIの要求を、本人認証で確かめた操作主体の枠で数える。
 * 超過は`429 RATE_LIMITED`とし、業務処理を行わない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#rate-limit
 * @see ./rate-limit.worker.test.ts
 */
export const rateLimit = createMiddleware<V1Env>(async function rateLimit(c, next) {
  await consumeOrReject(c.env.RATE_LIMITER, actorOf(c, c.var.sessionUser));
  await next();
});

/**
 * 一括精算の要求を、Access Tokenで確かめた呼び出し元のClient IDの枠で1回数える。
 * 落札者の人数は数えず、超過は`429 RATE_LIMITED`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#rate-limit
 * @see ../routes/settlement-routes.worker.test.ts
 */
export function rateLimitClient<E extends V1Env>(c: Context<E>, clientId: string): Promise<void> {
  return consumeOrReject(c.env.RATE_LIMITER, { clientId });
}

/**
 * Better Auth配下の管理・設定操作を、Points独自APIと同じ操作主体の枠で数える。
 * Better Auth自身の回数制限は、このあとにBetter Authが適用する。
 */
export const rateLimitAuthManagement = createMiddleware<ApiEnv>(
  async function rateLimitAuthManagement(c, next) {
    const sessionUser = await findSessionUser(c.env, c.req.raw.headers);
    await consumeOrReject(c.env.RATE_LIMITER, actorOf(c, sessionUser));
    await next();
  },
);

/**
 * Better Authが返す429へ、待機秒数をHTTP標準の`Retry-After`で付ける。
 * 本文はBetter Auth所定のものを保つ。
 */
export const retryAfterForAuthRateLimit = createMiddleware<ApiEnv>(
  async function retryAfterForAuthRateLimit(c, next) {
    await next();
    const retryAfter = c.res.headers.get("x-retry-after");
    if (c.res.status === 429 && retryAfter !== null) c.header("Retry-After", retryAfter);
  },
);

// --------------------------------------------------

/**
 * 操作主体の枠を1回数え、超過していれば`429 RATE_LIMITED`を投げる。
 * 60秒は再試行の目安とし、正確な解除時刻を表さない。
 */
async function consumeOrReject(limiter: RateLimit, actor: RateLimitActor): Promise<void> {
  if (!(await consumeApiRequest(limiter, actor))) {
    throw new ProblemError("RATE_LIMITED", { headers: { "Retry-After": "60" } });
  }
}

/**
 * 枠を分ける操作主体を返す。
 * Cookieセッションは本人のID、OAuth認証は本人のIDとClient IDの組、未ログインはCloudflareが確認した接続元IPとする。
 * CloudflareとローカルのMiniflareは、すべての要求に`CF-Connecting-IP`を付ける。
 */
function actorOf(c: Context, sessionUser: SessionUser | null): RateLimitActor {
  if (sessionUser === null) return { ip: c.req.header("cf-connecting-ip") ?? "" };
  return sessionUser.authMethod === "OAUTH"
    ? { userId: sessionUser.id, clientId: sessionUser.clientId }
    : { userId: sessionUser.id };
}
