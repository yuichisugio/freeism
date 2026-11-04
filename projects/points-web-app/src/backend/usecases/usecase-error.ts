/**
 * ユースケースが業務の条件で処理を止めた理由のコード。
 * HTTPの層が、同じコードのProblem Detailsへ変換する。
 */
export type UsecaseErrorCode =
  | "PERMISSION_DENIED"
  | "RESOURCE_NOT_FOUND"
  | "VERSION_CONFLICT"
  | "IDEMPOTENCY_KEY_REUSED"
  | "ACCOUNT_CLOSE_LAST_ADMIN"
  | "EVALUATION_CRITERION_IN_USE"
  | "ADMIN_TARGET_UNAVAILABLE"
  | "ADMIN_LIMIT_REACHED"
  | "POINT_PACKAGE_IN_USE"
  | "POINT_PACKAGE_LIMIT_EXCEEDED"
  | "VALIDATION_FAILED";

/**
 * 失敗の応答へ加える、各操作で定めた補足情報。
 * `itemIndexes`は、まとめての操作で失敗した要素の0から始まる位置とする。
 * `errors`は、項目ごとの入力エラーとする。
 */
export interface UsecaseErrorDetails {
  itemIndexes?: number[];
  errors?: UsecaseFieldError[];
}

/**
 * 入力エラーの1件。
 * 業務の条件で見つけた本文の誤りを、`VALIDATION_FAILED`の`errors`で返すときに使う。
 */
export interface UsecaseFieldError {
  field: string;
  code: string;
  message: string;
}

/**
 * ユースケースが業務の条件で処理を止めたことを表す例外。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 */
export class UsecaseError extends Error {
  constructor(
    readonly code: UsecaseErrorCode,
    readonly details: UsecaseErrorDetails = {},
  ) {
    super(code);
    this.name = "UsecaseError";
  }
}
