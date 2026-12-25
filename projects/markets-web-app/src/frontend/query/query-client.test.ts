import { onlineManager } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { sendApiRequest } from "../api/api-client.ts";
import { dataResponse, mockApi, problemResponse } from "../test/support/mock-api.ts";
import { dataQuery } from "./api-query.ts";
import { createQueryClient, shouldRetryQuery } from "./query-client.ts";

/** APIを失敗させて、画面が受け取る例外を得る。 */
async function failWith(respond: () => Response): Promise<Error> {
  mockApi("QUERY", "/auctions", respond);
  return sendApiRequest({ method: "QUERY", path: "/auctions" }).then(
    () => expect.unreachable(),
    (error: Error) => error,
  );
}

describe("取得の再試行", () => {
  it("通信の失敗と5xxは、2回まで再試行する", async () => {
    const failures = [
      await failWith(() => Response.error()),
      await failWith(() => problemResponse(503, "DEPENDENCY_UNAVAILABLE")),
    ];

    for (const failure of failures) {
      expect([0, 1, 2].map((count) => shouldRetryQuery(count, failure))).toEqual([
        true,
        true,
        false,
      ]);
    }
  });

  it("429を含む4xxは、再試行しない", async () => {
    const failures = [
      await failWith(() => problemResponse(404, "RESOURCE_NOT_FOUND")),
      await failWith(() => problemResponse(429, "RATE_LIMITED")),
    ];

    expect(failures.map((failure) => shouldRetryQuery(0, failure))).toEqual([false, false]);
  });
});

describe("取得の結果の扱い", () => {
  afterEach(() => onlineManager.setOnline(true));

  it("30秒の間は、同じ取得を送り直さない", async () => {
    const calls = mockApi("QUERY", "/me/points-connections", () => dataResponse([]));
    const queryClient = createQueryClient(vi.fn());
    const query = dataQuery("session", "/me/points-connections");

    await queryClient.fetchQuery(query);
    await queryClient.fetchQuery(query);

    expect(calls).toHaveLength(1);
  });

  it("公開の取得と本人用の取得は、同じ経路でも別に扱う", async () => {
    const calls = mockApi("QUERY", "/auctions", () => dataResponse([]));
    const queryClient = createQueryClient(vi.fn());

    await queryClient.fetchQuery(dataQuery("public", "/auctions"));
    await queryClient.fetchQuery(dataQuery("session", "/auctions"));

    expect(calls).toHaveLength(2);
  });

  it("ブラウザがオフラインでも、待たずに要求して失敗を返す", async () => {
    onlineManager.setOnline(false);
    const calls = mockApi("QUERY", "/auctions", () => problemResponse(400, "MALFORMED_REQUEST"));
    const queryClient = createQueryClient(vi.fn());

    await expect(queryClient.fetchQuery(dataQuery("public", "/auctions"))).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });

  it("退会済みの本人だと分かったら、知らせる", async () => {
    mockApi("QUERY", "/me/notifications", () => problemResponse(403, "ACCOUNT_CLOSED"));
    const onAccountClosed = vi.fn();
    const queryClient = createQueryClient(onAccountClosed);

    await expect(
      queryClient.fetchQuery(dataQuery("session", "/me/notifications")),
    ).rejects.toThrow();
    expect(onAccountClosed).toHaveBeenCalled();
  });
});
