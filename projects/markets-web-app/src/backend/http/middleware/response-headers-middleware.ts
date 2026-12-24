import { createMiddleware } from "hono/factory";
import { secureHeaders } from "hono/secure-headers";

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

/**
 * Workerが作る応答のセキュリティヘッダー。
 * 静的配信の`_headers`は、CSPの`script-src`にインラインスクリプトのハッシュを加えるほかは同じ値にする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#セキュリティヘッダー
 */
export const securityHeaders = secureHeaders({
  contentSecurityPolicy: {
    defaultSrc: ["'none'"],
    scriptSrc: ["'self'"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", "data:", "blob:"],
    fontSrc: ["'self'"],
    connectSrc: ["'self'", (c) => `wss://${(c.env as Env).APP_HOST}`],
    formAction: ["'self'"],
    baseUri: ["'none'"],
    objectSrc: ["'none'"],
    frameSrc: ["'none'"],
    frameAncestors: ["'none'"],
    manifestSrc: ["'self'"],
    workerSrc: ["'none'"],
    upgradeInsecureRequests: [],
  },
  permissionsPolicy: {
    camera: [],
    microphone: [],
    geolocation: [],
    payment: [],
    usb: [],
  },
});
