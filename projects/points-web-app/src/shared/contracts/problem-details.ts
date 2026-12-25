import * as v from "valibot";

/**
 * Points独自APIの失敗を表すエラーコード。
 * バックエンドの状態コードの表と画面の日英の辞書は、このコードをキーとする`Record`を`satisfies`で付け、過不足を型検査で見つける。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 * @see ../../backend/http/problem-details.ts
 * @see ../../frontend/i18n/messages.ts
 */
export const POINTS_ERROR_CODES = [
  "MALFORMED_REQUEST",
  "IDEMPOTENCY_KEY_REQUIRED",
  "OAUTH_QUERY_INVALID",
  "AUTHENTICATION_REQUIRED",
  "INVALID_ACCESS_TOKEN",
  "INSUFFICIENT_SCOPE",
  "ACCESS_TOKEN_CLIENT_MISMATCH",
  "PERMISSION_DENIED",
  "ACCOUNT_CLOSED",
  "REQUEST_ORIGIN_REJECTED",
  "RESOURCE_NOT_FOUND",
  "METHOD_NOT_ALLOWED",
  "VERSION_CONFLICT",
  "CONFIRMATION_CHANGED",
  "EXCHANGE_DISABLED",
  "EXCHANGE_RATE_UNAVAILABLE",
  "TRANSFER_DISABLED",
  "INSUFFICIENT_BALANCE",
  "AUTHORIZATION_UNAVAILABLE",
  "EVALUATION_CRITERION_INACTIVE",
  "SUBSTITUTION_SOURCE_NOT_CONFIRMED",
  "MONTHLY_EVALUATION_IN_PROGRESS",
  "IDEMPOTENCY_KEY_REUSED",
  "ACCOUNT_CLOSE_LAST_ADMIN",
  "EVALUATION_CRITERION_IN_USE",
  "ADMIN_TARGET_UNAVAILABLE",
  "ADMIN_LIMIT_REACHED",
  "OAUTH_CLIENT_LIMIT_REACHED",
  "POINT_PACKAGE_IN_USE",
  "POINT_PACKAGE_LIMIT_EXCEEDED",
  "ACCOUNTS_CONNECTION_NOT_FOUND",
  "ACCOUNTS_CONNECTION_ORIGIN_DUPLICATED",
  "ACCOUNTS_CONNECTION_NOT_PENDING",
  "ACCOUNTS_CONNECTION_WITHDRAWN",
  "ACCOUNTS_CONNECTION_NOT_ACTIVE",
  "ACCOUNTS_LINK_NOT_FOUND",
  "ACCOUNTS_DISCOVERY_INVALID",
  "ACCOUNTS_CLIENT_VERIFICATION_FAILED",
  "REQUEST_BODY_TOO_LARGE",
  "CONTENT_TYPE_UNSUPPORTED",
  "VALIDATION_FAILED",
  "DATA_EXPORT_TOO_LARGE",
  "RATE_LIMITED",
  "INTERNAL_ERROR",
  "DEPENDENCY_UNAVAILABLE",
  "ACCOUNTS_CLIENT_UNAUTHORIZED",
] as const;

/**
 * Points独自APIのエラーコード。
 */
export type PointsErrorCode = (typeof POINTS_ERROR_CODES)[number];

// --------------------------------------------------

/**
 * Problem Detailsの共通の項目と、複数の操作が返す任意の拡張項目。
 * 操作に固有の拡張項目は、`extendedProblemDetailsSchema()`でこの項目に加える。
 * `errors`の`row`はCSVの見出しを1行目とする行番号、`field`は項目名とする。
 * `itemIndexes`は、まとめての操作で失敗した要素の0から始まる位置とする。
 * `evaluationMonths`・`lastCompletedMonth`は、月別設定の失敗した月と、途中の月で失敗したときに確定済みの最後の月とする。
 * `lastCompletedRow`は、CSVの途中の行で確定に失敗したときに確定済みの最後の行番号とする。
 * `lastCompletedEntry`は、直接評価の途中の件で確定に失敗したときに確定済みの最後の件の1から始まる番号とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 */
const problemDetailsEntries = {
  type: v.pipe(v.string(), v.url()),
  title: v.string(),
  status: v.pipe(v.number(), v.integer()),
  code: v.picklist(POINTS_ERROR_CODES),
  requestId: v.string(),
  detail: v.optional(v.string()),
  instance: v.optional(v.string()),
  errors: v.optional(
    v.array(
      v.object({
        row: v.optional(v.pipe(v.number(), v.integer())),
        field: v.optional(v.string()),
        code: v.string(),
        message: v.string(),
      }),
    ),
  ),
  itemIndexes: v.optional(v.array(v.pipe(v.number(), v.integer()))),
  evaluationMonths: v.optional(v.array(v.string())),
  lastCompletedMonth: v.optional(v.string()),
  lastCompletedRow: v.optional(v.pipe(v.number(), v.integer())),
  lastCompletedEntry: v.optional(v.pipe(v.number(), v.integer())),
};

/**
 * Problem Details（`application/problem+json`）の本文。
 * 拡張項目を許すため、未定義の項目も受け付ける形にする。
 */
export const problemDetailsSchema = v.pipe(
  v.looseObject(problemDetailsEntries),
  v.metadata({ ref: "ProblemDetails" }),
);

/**
 * Problem Detailsの本文の型。
 */
export type ProblemDetails = v.InferOutput<typeof problemDetailsSchema>;

/**
 * 入力エラーの1件の型。
 */
export type ProblemFieldError = NonNullable<ProblemDetails["errors"]>[number];

/**
 * Problem Detailsの項目に、操作の拡張項目を加えた本文を作る。
 * `name`は、OpenAPIの`components.schemas`の名前とする。
 */
export function extendedProblemDetailsSchema<TEntries extends v.ObjectEntries>(
  name: string,
  entries: TEntries,
) {
  return v.pipe(v.looseObject({ ...problemDetailsEntries, ...entries }), v.metadata({ ref: name }));
}
