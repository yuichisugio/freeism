import type { BetterAuthOptions } from "better-auth";

import type { AuditLog } from "../../usecases/ports/audit-log.ts";
import { ExternalServiceError } from "../../usecases/ports/external-service-error.ts";
import type { Logger } from "../../usecases/ports/logger.ts";

type AppEnvironment = Env["APP_ENV"];

/**
 * 運用のログを、Workers Logsが項目ごとに検索できるオブジェクトで出力する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ログとメトリクス
 */
export function createLogger(environment: AppEnvironment): Logger {
  return {
    log: ({ error, ...entry }) =>
      console[entry.level]({
        app: "markets",
        environment,
        ...entry,
        ...(error !== undefined && { error: describeError(error) }),
      }),
  };
}

/**
 * 監査の記録を、処理時点を加えて運用のログと同じ形で出力する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#監査ログ
 */
export function createAuditLog(environment: AppEnvironment): AuditLog {
  return {
    record: (entry) =>
      console.info({
        app: "markets",
        environment,
        level: "info",
        event: "AUDIT",
        timestamp: new Date().toISOString(),
        resourceType: "USER",
        ...entry,
      }),
  };
}

/**
 * Better Authが出すログを、運用のログと同じ形で出力する。
 * 標準の出力は例外をそのまま出し、SQLの値に入ったセッションのトークンなどが漏れるため、置き換える。
 */
export function createAuthLogger(environment: AppEnvironment): BetterAuthOptions["logger"] {
  return {
    log: (level, message: unknown, ...details) => {
      const error = [message, ...details].find((detail) => detail instanceof Error);
      console[level]({
        app: "markets",
        environment,
        level,
        event: "BETTER_AUTH",
        // `Invalid origin: {URL}`のように、`:`の後には要求の値が入る。
        ...(typeof message === "string" && { message: message.split(":", 1)[0] }),
        ...(error && { error: describeError(error) }),
      });
    },
  };
}

/**
 * 例外の名前と発生箇所を返す。
 * 外部サービスの失敗には、状態コードとエラーコードを加える。
 * `message`には入力値やトークンが入りうるため、含めない。
 */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const frames = error.stack
    ?.replace(error.message, "")
    .split("\n")
    .filter((line) => /^\s+at /.test(line));
  const title =
    error instanceof ExternalServiceError
      ? [error.name, error.status, error.code].filter(Boolean).join(" ")
      : error.name;
  return [title, ...(frames ?? [])].join("\n");
}
