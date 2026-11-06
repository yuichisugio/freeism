import { type DefaultBodyType, http, HttpResponse, type StrictRequest } from "msw";
import { describe, expect, it, vi } from "vite-plus/test";

import { problemResponse } from "../test/support/api-responses";
import { server } from "../test/support/msw-server";
import { ApiError, authApiErrorOf, requestApi } from "./api-client";

/**
 * 経路へ届いた要求を記録して、成功の本文を返す応答を足す。
 * QUERYのような拡張のメソッドも受けるため、メソッドによらず受ける。
 */
function recordRequests(path: string, body: unknown = { data: {}, meta: { requestId: "req_1" } }) {
  const requests: StrictRequest<DefaultBodyType>[] = [];
  server.use(
    http.all(path, ({ request }) => {
      requests.push(request.clone());
      return HttpResponse.json(body as never);
    }),
  );
  return requests;
}

/**
 * 失敗した要求の例外を返す。
 */
async function rejectionOf(promise: Promise<unknown>): Promise<ApiError> {
  const error: unknown = await promise.catch((caught: unknown) => caught);
  if (!(error instanceof ApiError)) throw new Error("ApiErrorが投げられなかった");
  return error;
}

/**
 * 画面からPoints独自APIを呼ぶ処理を、送る要求と受け取る結果で確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#httpメソッドと入力
 * @see ./api-client.ts
 */
describe("APIの呼び出し", () => {
  it("QUERYは同じoriginの/api/v1へJSON本文で送り、条件がなければ{}を送る", async () => {
    const requests = recordRequests("/api/v1/me/point-balances");

    await requestApi("/me/point-balances");

    expect(requests).toHaveLength(1);
    expect(requests[0]?.method).toBe("QUERY");
    expect(new URL(requests[0]!.url).origin).toBe(location.origin);
    expect(requests[0]?.headers.get("Content-Type")).toBe("application/json");
    expect(await requests[0]?.json()).toEqual({});
  });

  it("QUERYの条件はJSON本文へ入れ、成功の本文{data, meta}を返す", async () => {
    const requests = recordRequests("/api/v1/search", {
      data: [{ id: "c1" }],
      meta: { requestId: "req_1", page: 1, pageSize: 20, hasPrevious: false, hasNext: false },
    });

    const body = await requestApi<{ data: { id: string }[] }>("/search", {
      body: { q: "コーヒー", page: 1 },
      access: "public",
    });

    expect(await requests[0]?.json()).toEqual({ q: "コーヒー", page: 1 });
    expect(body.data).toEqual([{ id: "c1" }]);
  });

  // MSWが受け取る要求は`credentials`を保たないため、`fetch()`へ渡した設定で確かめる。
  it("公開の取得はCookieを送らず、本人用の要求は同じoriginのCookieを送る", async () => {
    recordRequests("/api/v1/users/:userId");
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    await requestApi("/users/u1", { access: "public" });
    await requestApi("/users/u1");

    expect(fetchSpy.mock.calls.map(([, init]) => init?.credentials)).toEqual([
      "omit",
      "same-origin",
    ]);
  });

  it("確定はIdempotency-Keyのヘッダーを付けて送る", async () => {
    const requests = recordRequests("/api/v1/me/transfers");

    await requestApi("/me/transfers", {
      method: "POST",
      body: { amount: "10" },
      idempotencyKey: "key-1",
    });

    expect(requests[0]?.headers.get("Idempotency-Key")).toBe("key-1");
    expect(await requests[0]?.json()).toEqual({ amount: "10" });
  });

  it("DELETE以外で本文を省くと{}をJSONで送り、DELETEは本文を送らない", async () => {
    const requests = recordRequests("/api/v1/me/notifications/*");

    await requestApi("/me/notifications/read-all", { method: "POST" });
    await requestApi("/me/notifications/n1", { method: "DELETE" });

    expect(requests[0]?.headers.get("Content-Type")).toBe("application/json");
    expect(await requests[0]?.json()).toEqual({});
    expect(requests[1]?.headers.get("Content-Type")).toBeNull();
    expect(await requests[1]?.text()).toBe("");
  });

  it("CSVのFormDataは、区切り情報を含むmultipartとして送る", async () => {
    const requests = recordRequests("/api/v1/csv-imports/transfers");
    const form = new FormData();
    form.set("file", new File(["a,b\n"], "transfers.csv", { type: "text/csv" }));

    await requestApi("/csv-imports/transfers", { method: "POST", body: form });

    expect(requests[0]?.headers.get("Content-Type")).toMatch(/^multipart\/form-data; boundary=/);
  });

  it("本文のない成功（204）は、本文を読まずに終える", async () => {
    server.use(
      http.delete("/api/v1/me/notifications/:id", () => new HttpResponse(null, { status: 204 })),
    );

    await expect(
      requestApi<void>("/me/notifications/n1", { method: "DELETE" }),
    ).resolves.toBeUndefined();
  });

  // MSWは中止の合図で応答を止めないため、`fetch()`へ渡した合図で確かめる。
  it("取得の中止の合図を、fetch()へ渡す", async () => {
    recordRequests("/api/v1/search");
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const controller = new AbortController();

    await requestApi("/search", { signal: controller.signal });

    expect(fetchSpy.mock.calls[0]?.[1]?.signal).toBe(controller.signal);
  });
});

describe("Problem Detailsの読み取り", () => {
  it("エラーコード・入力エラー・状態コード・通信IDを持つApiErrorにする", async () => {
    server.use(
      http.all("/api/v1/csv-imports/transfers/preview", () =>
        problemResponse(
          422,
          {
            type: "https://points.freeism.app/problems/validation-failed",
            title: "Validation failed",
            status: 422,
            code: "VALIDATION_FAILED",
            requestId: "req_body",
            errors: [{ row: 2, field: "amount", code: "INVALID_AMOUNT", message: "Enter." }],
          },
          { "X-Request-Id": "req_header" },
        ),
      ),
    );

    const error = await rejectionOf(requestApi("/csv-imports/transfers/preview"));

    expect(error).toMatchObject({
      status: 422,
      code: "VALIDATION_FAILED",
      errors: [{ row: 2, field: "amount", code: "INVALID_AMOUNT", message: "Enter." }],
      requestId: "req_header",
      retryAfterSeconds: null,
    });
  });

  it("操作ごとの拡張項目は、Problem Detailsの本文のまま持つ", async () => {
    server.use(
      http.post("/api/v1/csv-imports/transfers", () =>
        problemResponse(409, { code: "INSUFFICIENT_BALANCE", lastCompletedRow: 3 }),
      ),
    );

    const error = await rejectionOf(requestApi("/csv-imports/transfers", { method: "POST" }));

    expect(error.problem).toMatchObject({ lastCompletedRow: 3 });
  });

  it.each([
    ["秒数", () => "30", 30],
    ["HTTP日時", () => new Date(Date.now() + 90_000).toUTCString(), 90],
    ["過ぎたHTTP日時", () => new Date(Date.now() - 5_000).toUTCString(), 0],
  ])("429のRetry-Afterの%sを、待つ秒数にする", async (_label, retryAfterOf, seconds) => {
    const retryAfter = retryAfterOf();
    server.use(
      http.all("/api/v1/search", () =>
        problemResponse(429, { code: "RATE_LIMITED" }, { "Retry-After": retryAfter }),
      ),
    );

    const error = await rejectionOf(requestApi("/search"));

    expect(error.code).toBe("RATE_LIMITED");
    // HTTP日時は秒より細かい時刻を持たないため、1秒の差を許す。
    expect(error.retryAfterSeconds).toBeGreaterThanOrEqual(seconds - 1);
    expect(error.retryAfterSeconds).toBeLessThanOrEqual(seconds);
  });

  it.each([
    ["Problem Detailsでない本文", new HttpResponse("<html>Bad gateway</html>", { status: 502 })],
    ["Points独自APIのコードでない本文", problemResponse(401, { code: "UNKNOWN_CODE" })],
  ])("%sは、コードのないApiErrorにする", async (_label, response) => {
    server.use(http.all("/api/v1/search", () => response));

    const error = await rejectionOf(requestApi("/search"));

    expect(error).toMatchObject({ code: null, problem: null, errors: [] });
    expect(error.status).toBe(response.status);
  });
});

describe("Better Authの失敗の読み取り", () => {
  it("Points独自APIのエラーコードは、そのコードのApiErrorにする", () => {
    const error = authApiErrorOf({ status: 403, code: "ACCOUNT_CLOSED" });

    expect(error).toMatchObject({ status: 403, code: "ACCOUNT_CLOSED" });
  });

  it("Better Auth独自のコードは、状態コードだけのApiErrorにする", () => {
    const error = authApiErrorOf({ status: 404, code: "PROVIDER_NOT_FOUND" });

    expect(error).toMatchObject({ status: 404, code: null, problem: null });
  });
});
