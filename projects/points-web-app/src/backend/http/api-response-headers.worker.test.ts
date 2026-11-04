import { describe, expect, it } from "vite-plus/test";

import { createTestBrowser } from "../test/support/test-browser";

/**
 * Points APIの応答に共通する通信ID・キャッシュ・セキュリティヘッダーと、見つからない経路のProblem Detailsを確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#応答のキャッシュ
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#セキュリティヘッダー
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 */
describe("Points APIの共通の応答", () => {
  it("登録されていない経路は、404 RESOURCE_NOT_FOUND のProblem Detailsを返す", async () => {
    const response = await createTestBrowser().fetch("/api/unknown");

    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toBe("application/problem+json");
    const problem = await response.json<Record<string, unknown>>();
    expect(problem).toEqual({
      type: "https://points.freeism.app/problems/resource-not-found",
      title: expect.any(String),
      status: 404,
      code: "RESOURCE_NOT_FOUND",
      requestId: response.headers.get("x-request-id"),
    });
  });

  it("送られた通信IDは使わず、通信ごとにPointsが発行したIDを返す", async () => {
    const browser = createTestBrowser();
    const sentRequestId = "req_00000000-0000-4000-8000-000000000000";

    const first = await browser.fetch("/api/unknown", {
      headers: { "x-request-id": sentRequestId },
    });
    const second = await browser.fetch("/api/unknown", {
      headers: { "x-request-id": sentRequestId },
    });

    const firstRequestId = first.headers.get("x-request-id");
    expect(firstRequestId).toMatch(
      /^req_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(firstRequestId).not.toBe(sentRequestId);
    expect(second.headers.get("x-request-id")).not.toBe(firstRequestId);
  });

  it.each([
    ["Points独自APIの失敗", "/api/v1/me/settings"],
    ["Better Authの応答", "/api/auth/get-session"],
  ])("%sにも、no-store・通信ID・セキュリティヘッダーを付ける", async (_, path) => {
    const response = await createTestBrowser().fetch(path);

    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-request-id")).toMatch(/^req_/);
    const contentSecurityPolicy = response.headers.get("content-security-policy") ?? "";
    expect(contentSecurityPolicy).toContain("default-src 'none'");
    expect(contentSecurityPolicy).toContain("frame-ancestors 'none'");
    expect(contentSecurityPolicy).toContain("connect-src 'self' wss://localhost");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("Problem DetailsのJSONを整形して返す", async () => {
    const response = await createTestBrowser().fetch("/api/unknown");

    expect(await response.text()).toMatch(/^\{\n {2}"type": /);
  });
});
