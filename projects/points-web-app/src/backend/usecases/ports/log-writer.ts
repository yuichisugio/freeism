/**
 * 構造化ログの重要度。
 */
export type LogLevel = "debug" | "info" | "warn" | "error";

/**
 * 構造化ログへ書く項目。
 * 処理の照合と運用に必要な項目だけとし、個別の対象ID・トークン・Cookie・Secret・メール・外部URL・本文は持たせない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#基盤のセキュリティと運用監視
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#監査ログ
 */
export interface LogEntry {
  level: LogLevel;
  event: string;
  environment: string;
  operation: string;
  outcome: string;
  code: string;
  requestId?: string;
  durationMs?: number;
  attempt?: number;
  resourceType?: string;
  timestamp?: string;
  affectedCount?: number;
  claimedCount?: number;
  releasedLinkCount?: number;
  previousStatus?: string;
  nextStatus?: string;
}

/**
 * 監査で記録する項目。
 * 重要度・`event`・処理時点の`timestamp`は、書く側が付ける。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#監査ログ
 */
export type AuditEntry = Omit<LogEntry, "level" | "event" | "timestamp">;

/**
 * 監査を記録する要求の、実行環境と通信ID。
 * HTTPの層が要求ごとに作り、監査を記録するユースケースへ渡す。
 */
export type AuditContext = Pick<AuditEntry, "environment" | "requestId">;

/**
 * 構造化ログを書く。
 * 出力に失敗しても、確定した業務結果と応答を保つため例外を投げない。
 */
export interface LogWriter {
  write(entry: LogEntry): void;
  /**
   * 監査の記録を、重要度`info`・`event`の`AUDIT`・処理時点を付けて書く。
   */
  audit(entry: AuditEntry): void;
}
