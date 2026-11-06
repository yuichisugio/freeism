import { type QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import type { SearchBody } from "../../shared/contracts/search";
import { apiQueryOptions } from "../query/api-query";
import { createQueryClient } from "../query/query-client";
import { problemResponse, sequentialResponses } from "../test/support/api-responses";
import { server } from "../test/support/msw-server";
import { LoadState } from "./load-state";

/**
 * 検索の結果を取得して、取得の状態に応じて描き分ける画面の例。
 */
function SearchResults() {
  const query = useQuery({
    ...apiQueryOptions<SearchBody>({ path: "/search", access: "public" }),
    retry: false,
  });
  return (
    <LoadState query={query} isEmpty={(body) => body.data.length === 0} empty={<p>0件</p>}>
      {(body) => (
        <ul>
          {body.data.map(({ id, name }) => (
            <li key={id}>{name}</li>
          ))}
        </ul>
      )}
    </LoadState>
  );
}

/**
 * 検索の結果を順に返す応答を足して、画面の例を描く。
 */
function renderSearchResults(...responses: (() => Response)[]): QueryClient {
  server.use(http.all("/api/v1/search", sequentialResponses(responses)));
  document.documentElement.lang = "ja";
  const queryClient = createQueryClient();
  render(
    <QueryClientProvider client={queryClient}>
      <SearchResults />
    </QueryClientProvider>,
  );
  return queryClient;
}

/**
 * 検索の成功の応答。
 * 画面の例が使う項目だけを持つ。
 */
function searchResults(names: string[]) {
  return () =>
    HttpResponse.json({
      data: names.map((name, index) => ({ id: `c${index}`, name })),
      meta: { requestId: "req_1" },
    });
}

/**
 * 取得の失敗の応答。
 */
function internalError() {
  return problemResponse(500, { code: "INTERNAL_ERROR" });
}

/**
 * 取得の状態の描き分けを、表示で確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#画面画面遷移取得データ
 * @see ./load-state.tsx
 */
describe("取得の状態の表示", () => {
  it("読み込み中を示してから、取得した内容を描く", async () => {
    renderSearchResults(searchResults(["コーヒー"]));

    expect(screen.getByRole("status", { name: "読み込み中" })).toBeTruthy();
    expect(await screen.findByText("コーヒー")).toBeTruthy();
  });

  it("0件は、取得の失敗と区別して0件の表示を描く", async () => {
    renderSearchResults(searchResults([]));

    expect(await screen.findByText("0件")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("取得の失敗は、失敗の内容と再読み込みの操作を示し、再読み込みで取得し直す", async () => {
    renderSearchResults(internalError, searchResults(["コーヒー"]));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "サーバーでエラーが起きました",
    );
    expect(screen.queryByText("0件")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "再読み込み" }));

    expect(await screen.findByText("コーヒー")).toBeTruthy();
  });

  it("取得し直しが失敗しても、取得済みの内容を残して失敗の内容を添える", async () => {
    const queryClient = renderSearchResults(searchResults(["コーヒー"]), internalError);
    expect(await screen.findByText("コーヒー")).toBeTruthy();

    await act(() => queryClient.refetchQueries());

    expect((await screen.findByRole("alert")).textContent).toContain(
      "サーバーでエラーが起きました",
    );
    expect(screen.getByText("コーヒー")).toBeTruthy();
  });
});
