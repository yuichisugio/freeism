import { createMiddleware } from "hono/factory";

import type { Logger } from "../../usecases/ports/logger.ts";
import type { AppEnv } from "../app-env.ts";
import { findOperationId } from "../openapi.ts";

/**
 * 要求ごとに、操作・結果・所要時間を運用のログへ1件出力する。
 * 想定外の例外は、原因を追えるように例外も渡す。
 * URLには個別の対象のIDが入るため、経路の`operationId`で操作を表す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ログとメトリクス
 */
export function requestLog(createLogger: (env: Env) => Logger) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const startedAt = Date.now();
    await next();
    const { status } = c.res;
    const { errorCode } = c.var;
    createLogger(c.env).log({
      level: status >= 500 ? "error" : "info",
      event: "HTTP_REQUEST",
      requestId: c.var.requestId,
      operation: findOperationId(c),
      outcome: status >= 500 ? "FAILED" : status >= 400 ? "REJECTED" : "SUCCEEDED",
      code: errorCode,
      durationMs: Date.now() - startedAt,
      ...(errorCode === "INTERNAL_ERROR" && { error: c.error }),
    });
  });
}
