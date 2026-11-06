import { QueryObserver } from "@tanstack/react-query";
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

  it("前の結果を残す指定では、同じ経路の条件を変えた取得中は前の結果を表示し、別の経路へ移ったら残さない", () => {
    const queryClient = createQueryClient();
    const firstPage = { data: ["page_1"], meta: { requestId: "req_1" } };
    const pageOf = (path: string, page: number) =>
      apiQueryOptions({ path, body: { page }, access: "public", keepPreviousPage: true });
    queryClient.setQueryData(pageOf("/criteria/a", 1).queryKey, firstPage);
    // 取得を始めずに、表示する結果だけを確かめる。
    const observer = new QueryObserver(queryClient, {
      ...pageOf("/criteria/a", 1),
      enabled: false,
    });

    observer.setOptions({ ...pageOf("/criteria/a", 2), enabled: false });
    expect(observer.getCurrentResult()).toMatchObject({ data: firstPage, isPlaceholderData: true });
    observer.setOptions({ ...pageOf("/criteria/b", 1), enabled: false });
    expect(observer.getCurrentResult().data).toBeUndefined();
  });
});
