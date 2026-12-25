import { createMiddleware } from "hono/factory";

import type { AppEnv } from "../app-env.ts";
import { ApiError } from "../problem-details.ts";

/**
 * 操作主体ごとの共通枠を1回数え、超えた要求を拒否する。
 * 本人を確認する`resolveViewer`の後に掛け、ログイン中は利用者ID、未ログインは接続元IPで数える。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#rate-limit
 */
export const commonRateLimit = createMiddleware<AppEnv>(async (c, next) => {
  const { viewer, dependencies } = c.var;
  const isAllowed = await dependencies.consumeRateLimit(
    viewer
      ? { type: "USER", userId: viewer.userId }
      : { type: "IP", address: c.req.header("CF-Connecting-IP") },
  );
  if (!isAllowed) throw new ApiError("RATE_LIMITED", { retryAfter: "60" });
  await next();
});

/**
 * Better Auth自身の回数制限の応答に、待機秒数をHTTP標準の`Retry-After`で加える。
 * 本文はBetter Authのまま返す。
 */
export const betterAuthRetryAfter = createMiddleware<AppEnv>(async (c, next) => {
  await next();
  const retryAfter = c.res.headers.get("X-Retry-After");
  if (retryAfter) c.header("Retry-After", retryAfter);
});
