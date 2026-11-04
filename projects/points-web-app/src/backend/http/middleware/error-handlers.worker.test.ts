import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { googleLogin, signInWith } from "../../test/support/oauth-login";
import { probeWorker } from "../../test/support/probe-api";
import { createTestBrowser } from "../../test/support/test-browser";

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
    const browser = createTestBrowser(probeWorker);
    await signInWith(browser, googleLogin());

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
