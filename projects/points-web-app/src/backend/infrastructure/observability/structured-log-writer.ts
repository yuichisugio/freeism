import type { LogEntry, LogLevel, LogWriter } from "../../usecases/ports/log-writer";

/**
 * 構造化ログへ出してよい項目。
 * 呼び出し元が業務の値を持つオブジェクトを渡しても、この項目だけを出す。
 */
const LOG_FIELDS = [
  "level",
  "event",
  "environment",
  "requestId",
  "operation",
  "outcome",
  "code",
  "durationMs",
  "attempt",
  "resourceType",
  "timestamp",
  "affectedCount",
  "claimedCount",
  "releasedLinkCount",
  "previousStatus",
  "nextStatus",
] as const satisfies readonly (keyof LogEntry)[];

/**
 * ログの重要度ごとの出力先。
 * Workers Logsはconsoleのメソッドからログの重要度を決める。
 */
const CONSOLE_OUTPUTS: Record<LogLevel, (log: Record<string, unknown>) => void> = {
  debug: (log) => console.debug(log),
  info: (log) => console.info(log),
  warn: (log) => console.warn(log),
  error: (log) => console.error(log),
};

/**
 * Workers Logsへ構造化ログを書く。
 * 監査も同じ構造化ログへ書く。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#基盤のセキュリティと運用監視
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#監査ログ
 * @see ./structured-log-writer.test.ts
 */
export const structuredLogWriter: LogWriter = {
  write: writeLog,
  audit: (entry) =>
    writeLog({ ...entry, level: "info", event: "AUDIT", timestamp: new Date().toISOString() }),
};

// --------------------------------------------------

/**
 * 許可した項目だけを、ログの重要度に合う出力先へ書く。
 */
function writeLog(entry: LogEntry): void {
  const log: Record<string, unknown> = { app: "points" };
  for (const field of LOG_FIELDS) {
    if (entry[field] !== undefined) log[field] = entry[field];
  }
  try {
    CONSOLE_OUTPUTS[entry.level](log);
  } catch {
    // ログの出力に失敗しても、確定した業務結果と応答を保ち、処理を再実行しない。
  }
}
