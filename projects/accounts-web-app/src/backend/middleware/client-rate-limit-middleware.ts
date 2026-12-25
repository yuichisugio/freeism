import { createMiddleware } from "hono/factory";

import type { Bindings } from "../hono-env";
import { requestError } from "../resource-api-response";
import type { ClientTokenVariables } from "./client-token-middleware";

/**
 * 資源APIの要求を、認証済みのClient IDごとに制限する。
 * `requireClientAccessToken`の後に置き、上限を超えた要求は、bodyの検査とD1の照合の前に429 `RATE_LIMITED`で拒否する。
 * 上限と期間は`cloudflare.config.ts`の`RESOURCE_API_RATE_LIMITER`で設定し、`Retry-After`はその期間に合わせる。
 * @see ../../../docs/specification/v0.1/main.ja.md
 * @see ../routes/resource-api-routes.worker.test.ts
 */
export const limitClientRequests = createMiddleware<{
  Bindings: Bindings;
  Variables: ClientTokenVariables;
}>(async (c, next) => {
  const { success } = await c.env.RESOURCE_API_RATE_LIMITER.limit({ key: c.get("clientId") });
  if (!success) {
    throw requestError(429, "RATE_LIMITED", "Too many requests from this client.", {
      "Retry-After": "60",
    });
  }
  await next();
});
