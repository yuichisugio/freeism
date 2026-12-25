import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";

import type { ApiErrorCode } from "../../shared/contracts/error-codes.ts";
import type { ProblemDetails } from "../../shared/contracts/problem-details.ts";
import type { AppEnv } from "./app-env.ts";

/** エラーコードごとのHTTP状態コード。 */
export const API_ERROR_STATUS = {
  MALFORMED_REQUEST: 400,
  AUTHENTICATION_REQUIRED: 401,
  PERMISSION_DENIED: 403,
  ACCOUNT_CLOSED: 403,
  REQUEST_ORIGIN_REJECTED: 403,
  RESOURCE_NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  CONTENT_TYPE_UNSUPPORTED: 415,
  REQUEST_BODY_TOO_LARGE: 413,
  VALIDATION_FAILED: 422,
  VERSION_CONFLICT: 409,
  CONFIRMATION_CHANGED: 409,
  IDEMPOTENCY_KEY_REQUIRED: 400,
  IDEMPOTENCY_KEY_REUSED: 409,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  DEPENDENCY_UNAVAILABLE: 503,
  AUCTION_ALREADY_STARTED: 409,
  AUCTION_CANCELLED: 409,
  AUCTION_NOT_OPEN: 409,
  BID_TOO_LOW: 409,
  BUY_NOW_PENDING: 409,
  BUY_NOW_QUANTITY_UNAVAILABLE: 409,
  BUY_NOW_UNAVAILABLE: 409,
  INVALID_PRICE_TICK: 422,
  INVALID_QUANTITY: 422,
  SELLER_CANNOT_BID: 403,
  ACCOUNT_CLOSE_BLOCKED: 409,
  POINTS_LINK_REQUIRED: 403,
  POINTS_UNLINK_BLOCKED: 409,
} satisfies Record<ApiErrorCode, ContentfulStatusCode>;

/** 失敗の応答に添える補足情報。 */
interface ProblemOptions extends Pick<ProblemDetails, "errors" | "auctionIds"> {
  /** `Retry-After`へ入れる、秒数かHTTP日時。 */
  retryAfter?: string;
}

/**
 * HTTPの受付で見つけた失敗。
 * `code`を持たせ、Honoの標準のミドルウェアが投げる`HTTPException`と区別する。
 */
export class ApiError extends HTTPException {
  readonly code: ApiErrorCode;
  readonly options: ProblemOptions;

  constructor(code: ApiErrorCode, options: ProblemOptions = {}) {
    super(API_ERROR_STATUS[code], { message: code });
    this.code = code;
    this.options = options;
  }
}

/**
 * Problem Detailsの応答を作る。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 */
export function problemResponse(
  c: Context<AppEnv>,
  code: ApiErrorCode,
  { retryAfter, ...extensions }: ProblemOptions = {},
): Response {
  const words = code.toLowerCase().split("_");
  const title = words.join(" ");
  const status = API_ERROR_STATUS[code];
  const problem: ProblemDetails = {
    type: `https://markets.freeism.app/problems/${words.join("-")}`,
    title: title.charAt(0).toUpperCase() + title.slice(1),
    status,
    code,
    requestId: c.var.requestId,
    ...extensions,
  };
  c.set("errorCode", code);
  if (status === 401) c.header("WWW-Authenticate", 'Cookie realm="Markets"');
  if (retryAfter) c.header("Retry-After", retryAfter);
  c.header("Content-Type", "application/problem+json");
  return c.body(JSON.stringify(problem), status);
}
