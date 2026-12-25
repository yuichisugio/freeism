import type { secureHeaders } from "hono/secure-headers";

/**
 * Honoの`secureHeaders()`の設定。
 */
type SecureHeadersOptions = NonNullable<Parameters<typeof secureHeaders>[0]>;

/**
 * Honoの`secureHeaders()`に渡す、Workerと静的配信で共通のセキュリティヘッダーの設定を作る。
 * CSPとPermissions Policyだけを明示し、HSTS・`X-Frame-Options`などはデフォルトを使う。
 * CSPは環境のホストに依存せず、すべての環境で同じ値にする。
 * @param inlineScriptHashes 最終HTMLから集めたインラインスクリプトのハッシュ。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#セキュリティヘッダー
 */
export function createSecureHeadersOptions(
  inlineScriptHashes: readonly string[],
): SecureHeadersOptions {
  return {
    contentSecurityPolicy: {
      defaultSrc: ["'none'"],
      scriptSrc: ["'self'", ...inlineScriptHashes],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:"],
      fontSrc: ["'self'"],
      connectSrc: ["'self'"],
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
