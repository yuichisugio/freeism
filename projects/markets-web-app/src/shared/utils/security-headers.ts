import type { Context } from "hono";
import { secureHeaders } from "hono/secure-headers";

/**
 * 静的配信とWorkerの応答に共通する、セキュリティヘッダーを付けるミドルウェアを作る。
 * CSPのホストは、変数の`APP_HOST`から組み立てる。
 * @param inlineScriptHashes CSPで許可する、静的HTMLのインラインスクリプトのハッシュ。Workerの応答では渡さない。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#セキュリティヘッダー
 * @see ../scripts/static-headers.ts
 */
export function createSecurityHeaders(inlineScriptHashes: readonly string[] = []) {
  return secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'none'"],
      scriptSrc: ["'self'", ...inlineScriptHashes],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:"],
      fontSrc: ["'self'"],
      connectSrc: [
        "'self'",
        (c: Context<{ Bindings: { APP_HOST: string } }>) => `wss://${c.env.APP_HOST}`,
      ],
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
}
