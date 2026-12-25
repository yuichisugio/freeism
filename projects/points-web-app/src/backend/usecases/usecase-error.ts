import type { RejectedWinner } from "../domain/settlements/settlement";

/**
 * ユースケースが業務の条件で処理を止めた理由のコード。
 * HTTPの層が、同じコードのProblem Detailsへ変換する。
 */
export type UsecaseErrorCode =
  | "PERMISSION_DENIED"
  | "INSUFFICIENT_SCOPE"
  | "OAUTH_QUERY_INVALID"
  | "RESOURCE_NOT_FOUND"
  | "VERSION_CONFLICT"
  | "IDEMPOTENCY_KEY_REUSED"
  | "ACCOUNT_CLOSE_LAST_ADMIN"
  | "EVALUATION_CRITERION_IN_USE"
  | "ADMIN_TARGET_UNAVAILABLE"
  | "ADMIN_LIMIT_REACHED"
  | "OAUTH_CLIENT_LIMIT_REACHED"
  | "POINT_PACKAGE_IN_USE"
  | "POINT_PACKAGE_LIMIT_EXCEEDED"
  | "VALIDATION_FAILED"
  | "CONFIRMATION_CHANGED"
  | "EXCHANGE_DISABLED"
  | "EXCHANGE_RATE_UNAVAILABLE"
  | "TRANSFER_DISABLED"
  | "INSUFFICIENT_BALANCE"
  | "AUTHORIZATION_UNAVAILABLE"
  | "EVALUATION_CRITERION_INACTIVE"
  | "SUBSTITUTION_SOURCE_NOT_CONFIRMED"
  | "MONTHLY_EVALUATION_IN_PROGRESS"
  | "DEPENDENCY_UNAVAILABLE"
  | "ACCOUNTS_CONNECTION_NOT_FOUND"
  | "ACCOUNTS_CONNECTION_ORIGIN_DUPLICATED"
  | "ACCOUNTS_CONNECTION_NOT_PENDING"
  | "ACCOUNTS_CONNECTION_WITHDRAWN"
  | "ACCOUNTS_CONNECTION_NOT_ACTIVE"
  | "ACCOUNTS_LINK_NOT_FOUND"
  | "ACCOUNTS_DISCOVERY_INVALID"
  | "ACCOUNTS_CLIENT_VERIFICATION_FAILED"
  | "ACCOUNTS_CLIENT_UNAUTHORIZED"
  | "DATA_EXPORT_TOO_LARGE";

/**
 * 失敗の応答へ加える、各操作で定めた補足情報。
 * `itemIndexes`は、まとめての操作で失敗した要素の0から始まる位置とする。
 * `errors`は、項目ごとの入力エラーとする。
 * `status`は、外部への依存の失敗（`DEPENDENCY_UNAVAILABLE`）のように、同じコードで原因ごとに分ける状態コードとする。
 * `retryAfter`は、待ち時間が分かる場合に`Retry-After`で返す値とする。
 * `evaluationMonths`は月別設定で失敗した月、`lastCompletedMonth`は途中の月で失敗したときに確定済みの最後の月とする。
 * `lastCompletedRow`は、CSVの途中の行で失敗したときに確定済みの最後の行番号とする。
 * `lastCompletedEntry`は、直接評価の途中の件で失敗したときに確定済みの最後の件の1から始まる番号とする。
 * `rejectedWinners`は、精算で拒否した落札者の位置と理由とする。
 */
export interface UsecaseErrorDetails {
  itemIndexes?: number[];
  rejectedWinners?: RejectedWinner[];
  errors?: UsecaseFieldError[];
  status?: 502 | 503 | 504;
  retryAfter?: string;
  evaluationMonths?: string[];
  lastCompletedMonth?: string;
  lastCompletedRow?: number;
  lastCompletedEntry?: number;
}

/**
 * 入力エラーの1件。
 * 業務の条件で見つけた本文の誤りを、`VALIDATION_FAILED`の`errors`で返すときに使う。
 * CSVの行別エラーは`row`に行番号を入れ、列に対応する場合だけ`field`を入れる。
 */
export interface UsecaseFieldError {
  row?: number;
  field?: string;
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
