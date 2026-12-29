import type { Context, ErrorHandler, NotFoundHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { routePath } from "hono/route";

import type { PointsErrorCode } from "../../../shared/contracts/problem-details";
import type { LogWriter } from "../../usecases/ports/log-writer";
import { UsecaseError } from "../../usecases/usecase-error";
import type { ApiEnv, RequestIdEnv } from "../api-env";
import { problemResponse, ProblemError } from "../problem-details";

/**
 * コードを持たない`HTTPException`を投げるHono標準の処理と、そのコード。
 * `csrf()`は他サイトからの要求を403、`sValidator()`は解析できない本文を400で拒否する。
 */
const STANDARD_EXCEPTION_CODES: Partial<Record<number, PointsErrorCode>> = {
  400: "MALFORMED_REQUEST",
  403: "REQUEST_ORIGIN_REJECTED",
};

/**
 * 応答開始前の例外を、Problem Detailsへ変換する`app.onError()`の処理を作る。
 * 想定外の例外は`500 INTERNAL_ERROR`とし、許可した項目だけを構造化ログへ記録する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 */
export function createErrorHandler(logWriter: LogWriter): ErrorHandler<ApiEnv> {
  return function handleError(error, c) {
    if (error instanceof ProblemError) return problemResponse(c, error.code, error.extension);
    if (error instanceof UsecaseError) {
      const { retryAfter, ...details } = error.details;
      const headers = retryAfter === undefined ? undefined : { "Retry-After": retryAfter };
      return problemResponse(c, error.code, { ...details, headers });
    }
    const code =
      error instanceof HTTPException ? STANDARD_EXCEPTION_CODES[error.status] : undefined;
    if (code !== undefined) return problemResponse(c, code);
    logWriter.write({
      level: "error",
      event: "REQUEST_FAILED",
      environment: c.env.APP_ENV,
      requestId: c.var.requestId,
      operation: `${c.req.method} ${routePath(c)}`,
      outcome: "FAILED",
      code: "INTERNAL_ERROR",
    });
    return problemResponse(c, "INTERNAL_ERROR");
  };
}

/**
 * 登録されていない経路へ、`404 RESOURCE_NOT_FOUND`を返す。
 */
export const handleNotFound: NotFoundHandler<ApiEnv> = function handleNotFound(c) {
  return problemResponse(c, "RESOURCE_NOT_FOUND");
};

/**
 * 経路はあるがメソッドを受け付けない要求へ、利用できるメソッドを`Allow`で示して405を返す。
 * Hono標準の`methodNotAllowed()`の`onMethodNotAllowed`へ渡す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#http状態コード
 */
export function respondMethodNotAllowed<E extends RequestIdEnv>(
  c: Context<E>,
  methods: string[],
): Response {
  return problemResponse(c, "METHOD_NOT_ALLOWED", { headers: { Allow: methods.join(", ") } });
}
