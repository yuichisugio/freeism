import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import { requestApi } from "../api/api-client";
import { problemResponse, sequentialResponses } from "../test/support/api-responses";
import { server } from "../test/support/msw-server";
import { createQueryClient } from "./query-client";

/**
 * 順に返す応答を足し、届いた要求の数を返す。
 * 応答を使い切った後は、最後の応答を返し続ける。
 */
function countRequests(responses: (() => Response)[]) {
  const counter = { count: 0 };
  const respond = sequentialResponses(responses);
  server.use(
    http.all("/api/v1/search", () => {
      counter.count += 1;
      return respond();
    }),
  );
  return counter;
}

/**
 * Problem Detailsの失敗の応答。
 */
function problem(status: number, code: string) {
  return () => problemResponse(status, { code });
}

/**
 * 画面のQueryClientの既定で取得する。
 * 再試行の待ち時間だけを0にして、再試行の有無を確かめる。
 */
function fetchSearch() {
  return createQueryClient().fetchQuery({
    queryKey: ["search"],
    queryFn: () => requestApi("/search"),
    retryDelay: 0,
  });
}

/**
 * 画面の取得データの既定の設定を、取得の再試行で確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#画面画面遷移取得データ
 * @see ./query-client.ts
 */
describe("取得データの既定の設定", () => {
  it("サーバーの一時的な失敗は、2回まで再試行する", async () => {
    const counter = countRequests([problem(503, "DEPENDENCY_UNAVAILABLE")]);

    await expect(fetchSearch()).rejects.toMatchObject({ status: 503 });

    expect(counter.count).toBe(3);
  });

  it("応答のない通信の失敗は、2回まで再試行する", async () => {
    const counter = countRequests([() => HttpResponse.error()]);

    await expect(fetchSearch()).rejects.toThrow();

    expect(counter.count).toBe(3);
  });

  it("再試行で成功すれば、その結果を返す", async () => {
    const counter = countRequests([
      problem(500, "INTERNAL_ERROR"),
      () => HttpResponse.json({ data: [], meta: { requestId: "req_1" } }),
    ]);

    await expect(fetchSearch()).resolves.toMatchObject({ data: [] });
    expect(counter.count).toBe(2);
  });

  it.each([
    [404, "RESOURCE_NOT_FOUND"],
    [422, "VALIDATION_FAILED"],
    [429, "RATE_LIMITED"],
  ])("%sの失敗は、送り直しても変わらないため再試行しない", async (status, code) => {
    const counter = countRequests([problem(status, code)]);

    await expect(fetchSearch()).rejects.toMatchObject({ status });

    expect(counter.count).toBe(1);
  });
});
