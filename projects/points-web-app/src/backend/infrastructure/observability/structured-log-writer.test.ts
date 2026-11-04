import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { LogEntry } from "../../usecases/ports/log-writer";
import { structuredLogWriter } from "./structured-log-writer";

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * 構造化ログに許可した項目だけを出し、出力先の失敗を業務処理へ伝えないことを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#基盤のセキュリティと運用監視
 */
describe("structuredLogWriter", () => {
  it("許可した項目だけを、ログの重要度に合う出力先へ書く", () => {
    const errorOutput = vi.spyOn(console, "error").mockImplementation(() => {});
    // 呼び出し元が業務の値を持つオブジェクトをそのまま渡した場合を表す。
    const entry: LogEntry = Object.assign(
      {
        level: "error",
        event: "REQUEST_FAILED",
        environment: "local",
        requestId: "req_550e8400-e29b-41d4-a716-446655440000",
        operation: "POST /api/v1/me/transfers",
        outcome: "FAILED",
        code: "INTERNAL_ERROR",
        durationMs: 12,
      } satisfies LogEntry,
      {
        userId: "private-user-id",
        email: "user@example.com",
        token: "secret-token",
        message: "SQL: UPDATE user SET ...",
      },
    );

    structuredLogWriter.write(entry);

    expect(errorOutput).toHaveBeenCalledWith({
      app: "points",
      level: "error",
      event: "REQUEST_FAILED",
      environment: "local",
      requestId: "req_550e8400-e29b-41d4-a716-446655440000",
      operation: "POST /api/v1/me/transfers",
      outcome: "FAILED",
      code: "INTERNAL_ERROR",
      durationMs: 12,
    });
  });

  it("監査は、重要度info・event AUDIT・処理時点を付けて書く", () => {
    vi.useFakeTimers({ now: new Date("2026-11-04T09:00:00.000Z") });
    const infoOutput = vi.spyOn(console, "info").mockImplementation(() => {});

    structuredLogWriter.audit({
      environment: "local",
      requestId: "req_550e8400-e29b-41d4-a716-446655440000",
      operation: "closeAccount",
      outcome: "SUCCESS",
      code: "OK",
      resourceType: "USER",
      previousStatus: "ACTIVE",
      nextStatus: "CLOSED",
    });

    expect(infoOutput).toHaveBeenCalledWith({
      app: "points",
      level: "info",
      event: "AUDIT",
      environment: "local",
      requestId: "req_550e8400-e29b-41d4-a716-446655440000",
      operation: "closeAccount",
      outcome: "SUCCESS",
      code: "OK",
      resourceType: "USER",
      timestamp: "2026-11-04T09:00:00.000Z",
      previousStatus: "ACTIVE",
      nextStatus: "CLOSED",
    });
    vi.useRealTimers();
  });

  it("出力先で失敗しても、例外を投げない", () => {
    vi.spyOn(console, "info").mockImplementation(() => {
      throw new Error("log output unavailable");
    });

    expect(() =>
      structuredLogWriter.write({
        level: "info",
        event: "EXPIRED_RECORDS_DELETED",
        environment: "local",
        operation: "DAILY_CLEANUP",
        outcome: "SUCCESS",
        code: "OK",
        affectedCount: 3,
      }),
    ).not.toThrow();
  });
});
