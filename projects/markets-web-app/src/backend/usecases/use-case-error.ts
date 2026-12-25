/** ユースケースが業務の失敗として返すコード。 */
export type UseCaseErrorCode =
  | "ACCOUNT_CLOSED"
  | "ACCOUNT_CLOSE_BLOCKED"
  | "AUCTION_ALREADY_STARTED"
  | "AUCTION_CANCELLED"
  | "AUCTION_NOT_OPEN"
  | "BID_TOO_LOW"
  | "BUY_NOW_PENDING"
  | "BUY_NOW_QUANTITY_UNAVAILABLE"
  | "BUY_NOW_UNAVAILABLE"
  | "CONFIRMATION_CHANGED"
  | "DEPENDENCY_UNAVAILABLE"
  | "IDEMPOTENCY_KEY_REUSED"
  | "INVALID_PRICE_TICK"
  | "INVALID_QUANTITY"
  | "PERMISSION_DENIED"
  | "POINTS_LINK_REQUIRED"
  | "POINTS_UNLINK_BLOCKED"
  | "RESOURCE_NOT_FOUND"
  | "SELLER_CANNOT_BID"
  | "VALIDATION_FAILED"
  | "VERSION_CONFLICT";

/** 業務の状態やPointsの情報と照らして見つけた、入力の誤り。 */
export interface InputViolation {
  code:
    | "REQUIRED"
    | "OUT_OF_RANGE"
    | "INVALID_AMOUNT"
    | "INVALID_PERIOD"
    | "PRICE_NOT_MULTIPLE_OF_TICK"
    | "BUY_NOW_NOT_ALLOWED"
    | "POINTS_ITEM_NOT_FOUND"
    | "POINTS_ITEM_INACTIVE"
    | "POINTS_PROVIDER_UNAVAILABLE"
    | "TOO_MANY_POINTS_ITEMS"
    | "POINTS_LINK_REQUIRED";
  /** 入力の項目。入れ子の項目は`.`でつなぐ。 */
  field?: string;
  /** CSVの行番号。見出しを1行目とする。 */
  row?: number;
  /** 即決価格の誤りに添える、求めた価格刻み。 */
  packageTick?: string;
}

interface UseCaseErrorDetails {
  /** `VALIDATION_FAILED`の、入力の誤りの一覧。 */
  errors?: InputViolation[];
  /** 退会や連携の解除を妨げているオークション。 */
  auctionIds?: string[];
  /** 外部サービスが`Retry-After`で示した、秒数か日時。 */
  retryAfter?: string;
}

/**
 * ユースケースの業務の失敗。
 * HTTPの状態コードと本文への変換は、`http/`のエラー処理が行う。
 */
export class UseCaseError extends Error {
  readonly code: UseCaseErrorCode;
  readonly details: UseCaseErrorDetails;

  /** `options.cause`には、運用のログに残す外部通信の例外を渡す。 */
  constructor(code: UseCaseErrorCode, details: UseCaseErrorDetails = {}, options?: ErrorOptions) {
    super(code, options);
    this.name = "UseCaseError";
    this.code = code;
    this.details = details;
  }
}
