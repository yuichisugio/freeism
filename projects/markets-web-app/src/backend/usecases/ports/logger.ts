/** 処理の結果。拒否は入力・権限・業務条件による失敗、失敗は障害とする。 */
export type OperationOutcome = "SUCCEEDED" | "REJECTED" | "FAILED";

/** ログを要求か業務の対象と照合するID。どちらかを必ず入れる。 */
type LogCorrelation =
  | { requestId: string; correlationId?: string }
  | {
      requestId?: never;
      /** オークションID、精算ID、PointsのリクエストIDのどれか。 */
      correlationId: string;
    };

/**
 * 構造化ログに出してよい項目。
 * 個別の対象のID、トークン、金額、利用者が入力した値、例外の`message`は入れない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ログとメトリクス
 */
export type LogEntry = LogCorrelation & {
  level: "info" | "warn" | "error";
  /** 出来事の種類を表す固定の名前。 */
  event: string;
  /** Markets独自APIでは`operationId`とする。 */
  operation?: string;
  outcome: OperationOutcome;
  /** 安定したエラーコード。 */
  code?: string;
  durationMs?: number;
  attempt?: number;
  /** 対象の種類。IDは含めない。 */
  resourceType?: string;
  /** 想定外の例外。名前と発生箇所だけを出力し、入力値の入る`message`は出力しない。 */
  error?: unknown;
};

/** 運用の構造化ログを出力する。 */
export interface Logger {
  log(entry: LogEntry): void;
}
