import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";

import type { PointsErrorCode, ProblemFieldError } from "../../shared/contracts/problem-details";
import type { RejectedWinner } from "../domain/settlements/settlement";
import type { RequestIdEnv } from "./api-env";

/**
 * Points独自APIのエラーコードと、その状態コード・固定の短い説明。
 * 共通のエラーコードと、各操作で定めたエラーコードを含める。
 * エラーコードの一覧は`shared/contracts`に置き、`satisfies`で過不足を型検査で見つける。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#http状態コード
 */
const PROBLEM_TYPES = {
  MALFORMED_REQUEST: { status: 400, title: "Malformed request" },
  IDEMPOTENCY_KEY_REQUIRED: { status: 400, title: "Idempotency key required" },
  OAUTH_QUERY_INVALID: { status: 400, title: "OAuth query invalid" },
  AUTHENTICATION_REQUIRED: { status: 401, title: "Authentication required" },
  INVALID_ACCESS_TOKEN: { status: 401, title: "Invalid access token" },
  INSUFFICIENT_SCOPE: { status: 403, title: "Insufficient scope" },
  ACCESS_TOKEN_CLIENT_MISMATCH: { status: 403, title: "Access token client mismatch" },
  PERMISSION_DENIED: { status: 403, title: "Permission denied" },
  ACCOUNT_CLOSED: { status: 403, title: "Account closed" },
  REQUEST_ORIGIN_REJECTED: { status: 403, title: "Request origin rejected" },
  RESOURCE_NOT_FOUND: { status: 404, title: "Resource not found" },
  METHOD_NOT_ALLOWED: { status: 405, title: "Method not allowed" },
  VERSION_CONFLICT: { status: 409, title: "Version conflict" },
  CONFIRMATION_CHANGED: { status: 409, title: "Confirmation changed" },
  EXCHANGE_DISABLED: { status: 409, title: "Exchange disabled" },
  EXCHANGE_RATE_UNAVAILABLE: { status: 409, title: "Exchange rate unavailable" },
  TRANSFER_DISABLED: { status: 409, title: "Transfer disabled" },
  INSUFFICIENT_BALANCE: { status: 409, title: "Insufficient balance" },
  AUTHORIZATION_UNAVAILABLE: { status: 409, title: "Authorization unavailable" },
  EVALUATION_CRITERION_INACTIVE: { status: 409, title: "Evaluation criterion inactive" },
  SUBSTITUTION_SOURCE_NOT_CONFIRMED: { status: 409, title: "Substitution source not confirmed" },
  MONTHLY_EVALUATION_IN_PROGRESS: { status: 409, title: "Monthly evaluation in progress" },
  IDEMPOTENCY_KEY_REUSED: { status: 409, title: "Idempotency key reused" },
  ACCOUNT_CLOSE_LAST_ADMIN: { status: 409, title: "Last app admin cannot close account" },
  EVALUATION_CRITERION_IN_USE: { status: 409, title: "Evaluation criterion in use" },
  ADMIN_TARGET_UNAVAILABLE: { status: 409, title: "Admin target unavailable" },
  ADMIN_LIMIT_REACHED: { status: 409, title: "Admin limit reached" },
  OAUTH_CLIENT_LIMIT_REACHED: { status: 409, title: "OAuth client limit reached" },
  POINT_PACKAGE_IN_USE: { status: 409, title: "Point package in use" },
  POINT_PACKAGE_LIMIT_EXCEEDED: { status: 409, title: "Point package limit exceeded" },
  ACCOUNTS_CONNECTION_NOT_FOUND: { status: 404, title: "Accounts connection not found" },
  ACCOUNTS_CONNECTION_ORIGIN_DUPLICATED: {
    status: 409,
    title: "Accounts connection origin duplicated",
  },
  ACCOUNTS_CONNECTION_NOT_PENDING: { status: 409, title: "Accounts connection not pending" },
  ACCOUNTS_CONNECTION_WITHDRAWN: { status: 409, title: "Accounts connection withdrawn" },
  ACCOUNTS_CONNECTION_NOT_ACTIVE: { status: 409, title: "Accounts connection not active" },
  ACCOUNTS_LINK_NOT_FOUND: { status: 404, title: "Accounts link not found" },
  ACCOUNTS_DISCOVERY_INVALID: { status: 422, title: "Accounts discovery invalid" },
  ACCOUNTS_CLIENT_VERIFICATION_FAILED: {
    status: 422,
    title: "Accounts client verification failed",
  },
  REQUEST_BODY_TOO_LARGE: { status: 413, title: "Request body too large" },
  CONTENT_TYPE_UNSUPPORTED: { status: 415, title: "Content type unsupported" },
  VALIDATION_FAILED: { status: 422, title: "Validation failed" },
  DATA_EXPORT_TOO_LARGE: { status: 422, title: "Data export too large" },
  RATE_LIMITED: { status: 429, title: "Rate limited" },
  INTERNAL_ERROR: { status: 500, title: "Internal error" },
  DEPENDENCY_UNAVAILABLE: { status: 503, title: "Dependency unavailable" },
  ACCOUNTS_CLIENT_UNAUTHORIZED: { status: 503, title: "Accounts client unauthorized" },
} as const satisfies Record<PointsErrorCode, { status: ContentfulStatusCode; title: string }>;

/**
 * Problem Detailsに加える入力エラー・各操作で定めた補足情報と、応答ヘッダー。
 * `itemIndexes`は、まとめての操作で失敗した要素の0から始まる位置とする。
 * `status`は、同じコードで原因ごとに分ける状態コードとし、省略時はコードの既定の状態コードとする。
 * `evaluationMonths`・`lastCompletedMonth`は、月別設定の失敗した月と、途中の月で失敗したときに確定済みの最後の月とする。
 * `lastCompletedRow`は、CSVの途中の行で確定に失敗したときに確定済みの最後の行番号とする。
 * `lastCompletedEntry`は、直接評価の途中の件で確定に失敗したときに確定済みの最後の件の1から始まる番号とする。
 * `rejectedWinners`は、精算で拒否した落札者の位置と理由とする。
 */
interface ProblemExtension {
  errors?: ProblemFieldError[];
  itemIndexes?: number[];
  rejectedWinners?: RejectedWinner[];
  evaluationMonths?: string[];
  lastCompletedMonth?: string;
  lastCompletedRow?: number;
  lastCompletedEntry?: number;
  status?: ContentfulStatusCode;
  headers?: Record<string, string>;
}

/**
 * Points独自APIの失敗を、応答のコードを持たせて投げる例外。
 * `app.onError()`が、このコードのProblem Detailsへ変換する。
 * コードを持たない`HTTPException`（`csrf()`の403など）と区別する。
 */
export class ProblemError extends HTTPException {
  constructor(
    readonly code: PointsErrorCode,
    readonly extension: ProblemExtension = {},
  ) {
    super(PROBLEM_TYPES[code].status, { message: code });
    this.name = "ProblemError";
  }
}

/**
 * Problem Detailsの応答を作る。
 * `type`は問題の種類を示す安定したHTTPS URI、`requestId`は今回の通信IDとする。
 */
export function problemResponse<E extends RequestIdEnv>(
  c: Context<E>,
  code: PointsErrorCode,
  { headers, status = PROBLEM_TYPES[code].status, ...members }: ProblemExtension = {},
): Response {
  const { title } = PROBLEM_TYPES[code];
  return c.json(
    {
      type: `https://points.freeism.app/problems/${code.toLowerCase().replaceAll("_", "-")}`,
      title,
      status,
      code,
      requestId: c.var.requestId,
      ...members,
    },
    status,
    { ...headers, "Content-Type": "application/problem+json" },
  );
}
