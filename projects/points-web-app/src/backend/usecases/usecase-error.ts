/**
 * ユースケースが業務の条件で処理を止めた理由のコード。
 * HTTPの層が、同じコードのProblem Detailsへ変換する。
 */
export type UsecaseErrorCode =
  | "PERMISSION_DENIED"
  | "RESOURCE_NOT_FOUND"
  | "IDEMPOTENCY_KEY_REUSED"
  | "ACCOUNT_CLOSE_LAST_ADMIN";

/**
 * ユースケースが業務の条件で処理を止めたことを表す例外。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 */
export class UsecaseError extends Error {
  constructor(readonly code: UsecaseErrorCode) {
    super(code);
    this.name = "UsecaseError";
  }
}
