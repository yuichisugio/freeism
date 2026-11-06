import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vite-plus/test";

import { server } from "../test/support/msw-server";
import { apiQueryOptions } from "./api-query";
import { createQueryClient } from "./query-client";

/**
 * Points独自APIの取得の設定を、`queryKey`と送る要求で確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#画面画面遷移取得データ
 * @see ./api-query.ts
 */
describe("Points独自APIの取得の設定", () => {
  it("queryKeyへ、認証の扱い・経路・条件をすべて含める", () => {
    expect(
      apiQueryOptions({ path: "/search", body: { q: "a", page: 2 }, access: "public" }).queryKey,
    ).toEqual(["api", "public", "/search", { q: "a", page: 2 }]);
    expect(apiQueryOptions({ path: "/me/point-balances", access: "session" }).queryKey).toEqual([
      "api",
      "session",
      "/me/point-balances",
      {},
    ]);
  });

  // MSWが受け取る要求は`credentials`と中止の合図を保たないため、`fetch()`へ渡した設定で確かめる。
  it("条件を本文へ入れたQUERYを、中止の合図と認証の扱いを付けて送る", async () => {
    const bodies: unknown[] = [];
    server.use(
      http.all("/api/v1/search", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ data: [], meta: { requestId: "req_1" } });
      }),
    );
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    await createQueryClient().fetchQuery(
      apiQueryOptions({ path: "/search", body: { q: "a" }, access: "public" }),
    );

    expect(bodies).toEqual([{ q: "a" }]);
    expect(fetchSpy.mock.calls[0]?.[1]).toMatchObject({
      method: "QUERY",
      credentials: "omit",
      signal: expect.any(AbortSignal),
    });
  });
});
