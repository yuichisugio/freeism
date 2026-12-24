import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { prettyJSON } from "hono/pretty-json";
import { requestId } from "hono/request-id";

import { createSecurityHeaders } from "../../shared/utils/security-headers.ts";
import type { Logger } from "../usecases/ports/logger.ts";
import type { AppEnv, Dependencies } from "./app-env.ts";
import { handleError, handleNotFound } from "./middleware/error-handlers.ts";
import { requestLog } from "./middleware/request-log-middleware.ts";
import { commonResponseHeaders } from "./middleware/response-headers-middleware.ts";

/**
 * 全経路に共通する前後処理を掛けたHonoアプリを作る。
 * 実装はWorkerのisolateで1回だけ組み立て、以後の要求で使い回す。
 * 設定の誤りで組み立てに失敗しても原因をログに残せるように、運用のログだけは先に用意する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#httpリクエストhttpレスポンス
 */
export function createBaseApp(
  createLogger: (env: Env) => Logger,
  createDependencies: (env: Env) => Dependencies,
) {
  let dependencies: Dependencies | undefined;
  return new Hono<AppEnv>()
    .onError(handleError)
    .notFound(handleNotFound)
    .use(
      requestId({ headerName: "", generator: () => `req_${crypto.randomUUID()}` }),
      createSecurityHeaders(),
      commonResponseHeaders,
      prettyJSON({ force: true }),
      requestLog(createLogger),
      createMiddleware<AppEnv>(async (c, next) => {
        dependencies ??= createDependencies(c.env);
        c.set("dependencies", dependencies);
        await next();
      }),
    );
}
