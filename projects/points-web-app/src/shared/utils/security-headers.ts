import type { secureHeaders } from "hono/secure-headers";

/**
 * Honoの`secureHeaders()`の設定。
 */
type SecureHeadersOptions = NonNullable<Parameters<typeof secureHeaders>[0]>;

/**
 * Honoの`secureHeaders()`に渡す、Workerと静的配信で共通のセキュリティヘッダーの設定を作る。
 * CSPとPermissions Policyだけを明示し、HSTS・`X-Frame-Options`などはデフォルトを使う。
 * `appHost`は対象の環境のホスト、`inlineScriptHashes`は最終HTMLから集めたインラインスクリプトのハッシュとする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#セキュリティヘッダー
 */
export function createSecureHeadersOptions({
  appHost,
  inlineScriptHashes,
}: {
  appHost: string;
  inlineScriptHashes: readonly string[];
}): SecureHeadersOptions {
  return {
    contentSecurityPolicy: {
      defaultSrc: ["'none'"],
      scriptSrc: ["'self'", ...inlineScriptHashes],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:"],
      fontSrc: ["'self'"],
      connectSrc: ["'self'", `wss://${appHost}`],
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
  };
}
