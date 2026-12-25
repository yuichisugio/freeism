import { describe, expect, it } from "vite-plus/test";

import type { DataResponse } from "../../shared/contracts/responses.ts";
import { dataResponse, mockApi, problemResponse, server } from "../test/support/mock-api.ts";
import { ApiError, apiPath, ConnectionError, sendApiRequest } from "./api-client.ts";

describe("sendApiRequest", () => {
  it("取得では、QUERYとJSONの本文を送り、応答の本文を返す", async () => {
    const calls = mockApi("QUERY", "/auctions", () => dataResponse([{ auctionId: "a" }]));

    const response = await sendApiRequest<DataResponse<{ auctionId: string }[]>>({
      method: "QUERY",
      path: "/auctions",
      body: { page: 2 },
    });

    expect(response.data).toEqual([{ auctionId: "a" }]);
    expect(calls[0]?.body).toEqual({ page: 2 });
    expect(calls[0]?.request.headers.get("Content-Type")).toBe("application/json");
    expect(calls[0]?.request.headers.get("Accept")).toBe(
      "application/json, application/problem+json",
    );
  });

  it("入力のない取得と確定では、空のオブジェクトを本文にする", async () => {
    const calls = mockApi("POST", "/me/reopening", () => dataResponse({}));

    await sendApiRequest({ method: "POST", path: "/me/reopening" });

    expect(calls[0]?.body).toEqual({});
  });

  it("DELETEは本文を付けず、204では何も返さない", async () => {
    const calls = mockApi("DELETE", "/me/watchlist/:id", () => new Response(null, { status: 204 }));

    const response = await sendApiRequest({ method: "DELETE", path: "/me/watchlist/a" });

    expect(response).toBeUndefined();
    expect(calls[0]?.request.headers.has("Content-Type")).toBe(false);
  });

  it("CSVのファイルは、multipart/form-dataで送る", async () => {
    const calls = mockApi("POST", "/me/auctions/import", () => dataResponse({}));
    const body = new FormData();
    body.append("file", new File(["title"], "auctions.csv"));

    await sendApiRequest({ method: "POST", path: "/me/auctions/import", body });

    expect(calls[0]?.request.headers.get("Content-Type")).toMatch(/^multipart\/form-data/);
  });

  it("Idempotency-Keyを、ヘッダーで送る", async () => {
    const calls = mockApi("POST", "/me/auctions", () => dataResponse({}));

    await sendApiRequest({ method: "POST", path: "/me/auctions", idempotencyKey: "key-1" });

    expect(calls[0]?.request.headers.get("Idempotency-Key")).toBe("key-1");
  });

  it("Problem Detailsの失敗では、コード・通信ID・入力エラー・待ち時間を持つ例外にする", async () => {
    const errors = [{ row: 2, field: "title", code: "REQUIRED" as const, message: "Required." }];
    mockApi("POST", "/me/auctions", () =>
      problemResponse(422, "VALIDATION_FAILED", { errors, headers: { "Retry-After": "60" } }),
    );

    const failure = await sendApiRequest({ method: "POST", path: "/me/auctions" }).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({
      status: 422,
      code: "VALIDATION_FAILED",
      requestId: "req_test",
      retryAfterSeconds: 60,
      problem: { errors },
    });
  });

  it("コードのない失敗では、状態コードと通信IDを持つ例外にする", async () => {
    mockApi(
      "QUERY",
      "/auctions",
      () => new Response("Bad gateway", { status: 502, headers: { "X-Request-Id": "req_edge" } }),
    );

    const failure = await sendApiRequest({ method: "QUERY", path: "/auctions" }).catch(
      (error: unknown) => error,
    );

    expect(failure).toMatchObject({ status: 502, requestId: "req_edge" });
    expect((failure as ApiError).code).toBeUndefined();
  });

  it("応答を受け取れない場合は、接続の失敗とする", async () => {
    mockApi("QUERY", "/auctions", () => Response.error());

    await expect(sendApiRequest({ method: "QUERY", path: "/auctions" })).rejects.toBeInstanceOf(
      ConnectionError,
    );
    expect(server.listHandlers()).toHaveLength(1);
  });
});

describe("apiPath", () => {
  it("経路に入れる値を、1つの区切りとして書き出す", () => {
    expect(apiPath`/auctions/${"a/../b"}/bids`).toBe("/auctions/a%2F..%2Fb/bids");
  });
});
