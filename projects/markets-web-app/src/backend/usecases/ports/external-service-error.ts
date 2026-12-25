interface ExternalServiceErrorDetails {
  /** HTTPの状態コード。 */
  status: number;
  /** 接続先の安定したエラーコード。 */
  code?: string;
  /** 接続先のリクエストID。 */
  requestId?: string;
  /** 接続先が示した待ち時間。秒数か日時とする。 */
  retryAfter?: string;
}

/**
 * 外部サービスが返した失敗の応答。
 * 運用のログで原因を追えるように、応答の本文のうち、値の入らない項目だけを持つ。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ログとメトリクス
 */
export class ExternalServiceError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly requestId: string | undefined;
  readonly retryAfter: string | undefined;

  constructor({ status, code, requestId, retryAfter }: ExternalServiceErrorDetails) {
    super("External service returned a failure");
    this.name = "ExternalServiceError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.retryAfter = retryAfter;
  }
}
