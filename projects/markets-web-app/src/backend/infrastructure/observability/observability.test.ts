import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createAuditLog, createAuthLogger, createLogger } from "./logger.ts";
import { createMetrics } from "./metrics.ts";

afterEach(() => vi.restoreAllMocks());

describe("createLogger", () => {
  it.each(["info", "warn", "error"] as const)(
    "%sのログを、アプリと環境を加えた構造化データで出力する",
    (level) => {
      const output = vi.spyOn(console, level).mockImplementation(() => {});
      createLogger("staging").log({
        level,
        event: "HTTP_REQUEST",
        requestId: "req_1",
        operation: "placeBid",
        outcome: "REJECTED",
        code: "BID_TOO_LOW",
        durationMs: 12,
      });
      expect(output).toHaveBeenCalledExactlyOnceWith({
        app: "markets",
        environment: "staging",
        level,
        event: "HTTP_REQUEST",
        requestId: "req_1",
        operation: "placeBid",
        outcome: "REJECTED",
        code: "BID_TOO_LOW",
        durationMs: 12,
      });
    },
  );
});

describe("想定外の例外のログ", () => {
  it("例外の名前と発生箇所だけを出力し、入力値の入るmessageを出さない", () => {
    const output = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new TypeError("Failed query\nparams: secret\n    at secret-user-input");
    createLogger("staging").log({
      level: "error",
      event: "HTTP_REQUEST",
      requestId: "req_1",
      outcome: "FAILED",
      error,
    });
    const [entry] = output.mock.calls[0]!;
    expect(entry.error).toMatch(/^TypeError\n\s+at .*observability\.test\.ts/);
    expect(JSON.stringify(entry)).not.toContain("secret");
  });
});

describe("createAuthLogger", () => {
  it("Better Authのログから、種類だけを残し、要求に入っていたURLを除く", () => {
    const output = vi.spyOn(console, "error").mockImplementation(() => {});
    createAuthLogger("staging")!.log!(
      "error",
      "Invalid callbackURL: https://evil.example.com/?a=b",
    );
    expect(output).toHaveBeenCalledExactlyOnceWith({
      app: "markets",
      environment: "staging",
      level: "error",
      event: "BETTER_AUTH",
      message: "Invalid callbackURL",
    });
  });
});

describe("createAuditLog", () => {
  it("処理時点と状態の変化を、監査の記録として出力する", () => {
    const output = vi.spyOn(console, "info").mockImplementation(() => {});
    createAuditLog("production").record({
      requestId: "req_2",
      operation: "closeAccount",
      outcome: "SUCCEEDED",
      previousStatus: "ACTIVE",
      nextStatus: "CLOSED",
    });
    expect(output).toHaveBeenCalledExactlyOnceWith({
      app: "markets",
      environment: "production",
      level: "info",
      event: "AUDIT",
      timestamp: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/),
      resourceType: "USER",
      requestId: "req_2",
      operation: "closeAccount",
      outcome: "SUCCEEDED",
      previousStatus: "ACTIVE",
      nextStatus: "CLOSED",
    });
  });
});

describe("createMetrics", () => {
  it("種類を表す項目をblob、数値をdouble、出来事をindexへ書き込む", () => {
    const points: AnalyticsEngineDataPoint[] = [];
    const dataset = { writeDataPoint: (point?: AnalyticsEngineDataPoint) => points.push(point!) };
    createMetrics(dataset as never, "production").record({
      event: "SETTLEMENT",
      outcome: "DEPENDENCY_UNAVAILABLE",
      resourceStatus: "DEBITING",
      durationMs: 850,
      delaySeconds: 30,
      attempt: 2,
    });
    expect(points).toEqual([
      {
        indexes: ["SETTLEMENT"],
        blobs: ["SETTLEMENT", "markets", "production", "DEPENDENCY_UNAVAILABLE", "DEBITING"],
        doubles: [1, 850, 30, 2],
      },
    ]);
  });
});
