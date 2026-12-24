import { createMiddleware } from "hono/factory";

import type { AppEnv } from "../app-env.ts";

/**
 * 通信IDを`X-Request-Id`へ入れ、応答の保存を禁止する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#応答のキャッシュ
 */
export const commonResponseHeaders = createMiddleware<AppEnv>(async (c, next) => {
  await next();
  c.header("X-Request-Id", c.var.requestId);
  c.header("Cache-Control", "no-store");
});
