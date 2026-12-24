import { createMiddleware } from "hono/factory";

import type { AppEnv } from "../app-env.ts";
import { ApiError } from "../problem-details.ts";

/**
 * 同一originの画面からの、WebSocketへの切り替えの要求だけを通す。
 * WebSocketの接続はCORSの制限を受けず、`csrf()`もGETを検査しないため、ここで要求元を確かめる。
 * `Origin`はどのブラウザも送るため必須とし、`Sec-Fetch-Site`は送らないブラウザがあるため、あれば確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#リアルタイム配信
 */
export const sameOriginWebSocket = createMiddleware<AppEnv>(async (c, next) => {
  const fetchSite = c.req.header("Sec-Fetch-Site");
  if (
    c.req.header("Origin") !== new URL(c.req.url).origin ||
    (fetchSite !== undefined && fetchSite !== "same-origin")
  ) {
    throw new ApiError("REQUEST_ORIGIN_REJECTED");
  }
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") {
    throw new ApiError("MALFORMED_REQUEST");
  }
  await next();
});
