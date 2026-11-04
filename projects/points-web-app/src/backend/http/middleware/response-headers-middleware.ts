import { createMiddleware } from "hono/factory";
import { requestId } from "hono/request-id";
import { secureHeaders } from "hono/secure-headers";

import { createSecureHeadersOptions } from "../../../shared/utils/security-headers";
import { createPrefixedId } from "../../domain/ids/prefixed-id";
import type { ApiEnv } from "../api-env";

/**
 * 通信ごとに、`req_`付きUUIDの通信IDを発行する。
 * 呼び出し元が送ったIDは使わない。
 * `headerName: ''`では応答ヘッダーを設定しないため、`exposeRequestId`で付ける。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */
export const issueRequestId = requestId({
  headerName: "",
  generator: () => createPrefixedId("req"),
});

/**
 * 応答の`X-Request-Id`へ、今回の通信IDを付ける。
 * Better Authの応答とProblem Detailsを含め、すべての応答に付ける。
 * @see ../api-response-headers.worker.test.ts
 */
export const exposeRequestId = createMiddleware<ApiEnv>(async function exposeRequestId(c, next) {
  await next();
  c.header("X-Request-Id", c.var.requestId);
});

/**
 * 成功・失敗の応答と、Better Authが返す応答に`Cache-Control: no-store`を付ける。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#応答のキャッシュ
 */
export const noStore = createMiddleware(async function noStore(c, next) {
  await next();
  c.header("Cache-Control", "no-store");
});

let applySecureHeaders: ReturnType<typeof secureHeaders> | undefined;

/**
 * Workerの応答へ、静的配信と共通のセキュリティヘッダーを付ける。
 * CSPの接続先は環境のホストで決まるため、isolateごとに最初の要求で1回だけ作る。
 * Workerの応答はHTMLのインラインスクリプトを含まないため、ビルド時に集めるハッシュは入れない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#セキュリティヘッダー
 */
export const securityHeaders = createMiddleware<ApiEnv>(function securityHeaders(c, next) {
  applySecureHeaders ??= secureHeaders(
    createSecureHeadersOptions({ appHost: c.env.APP_HOST, inlineScriptHashes: [] }),
  );
  return applySecureHeaders(c, next);
});
