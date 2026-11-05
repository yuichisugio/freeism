import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { signInAsNewUser } from "../../test/support/oauth-login";
import { probeWorker } from "../../test/support/probe-api";
import { structuredLogWriter } from "../../infrastructure/observability/structured-log-writer";
import { UsecaseError } from "../../usecases/usecase-error";
import type { ApiEnv } from "../api-env";
import { createErrorHandler } from "./error-handlers";

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * 応答開始前の想定外の例外を、内部の情報を含めないProblem Detailsへ変換することを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 */
describe("想定外の例外", () => {
  it("500 INTERNAL_ERROR を返し、同じ通信IDで運用ログへ記録する", async () => {
    const errorOutput = vi.spyOn(console, "error").mockImplementation(() => {});
    const { browser } = await signInAsNewUser(probeWorker);

    const response = await browser.fetch("/api/v1/probe/failures");

    expect(response.status).toBe(500);
    const body = await response.text();
    expect(body).not.toContain("internal details");
    const requestId = response.headers.get("x-request-id");
    expect(JSON.parse(body)).toMatchObject({ status: 500, code: "INTERNAL_ERROR", requestId });
    expect(errorOutput).toHaveBeenCalledWith(
      expect.objectContaining({ level: "error", code: "INTERNAL_ERROR", requestId }),
    );
  });
});

/**
 * ユースケースの失敗の補足情報を、Problem Detailsへそのまま入れることを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 */
describe("ユースケースの失敗", () => {
  it("CSVの行番号付きの入力エラーと、確定済みの最後の行番号を返す", async () => {
    const app = new Hono<ApiEnv>()
      .get("/failure", () => {
        throw new UsecaseError("INSUFFICIENT_BALANCE", {
          errors: [{ row: 4, code: "INSUFFICIENT_BALANCE", message: "Reduce the amount." }],
          lastCompletedRow: 3,
        });
      })
      .onError(createErrorHandler(structuredLogWriter));

    const response = await app.request("/failure", {}, env);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: "INSUFFICIENT_BALANCE",
      errors: [{ row: 4, code: "INSUFFICIENT_BALANCE", message: "Reduce the amount." }],
      lastCompletedRow: 3,
    });
  });
});
