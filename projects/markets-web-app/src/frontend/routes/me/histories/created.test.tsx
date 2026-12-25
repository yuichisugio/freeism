import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { mockApi, pageResponse, problemResponse } from "../../../test/support/mock-api.ts";
import { mockAuth } from "../../../test/support/mock-auth.ts";
import { renderApp } from "../../../test/support/render-app.tsx";

const ACCOUNTS = [{ userId: "user-a", name: "青葉" }];

describe("出品履歴", () => {
  it("自分のオークションを表示し、ほかの履歴と出品の画面へ移れる", async () => {
    mockAuth({ accounts: ACCOUNTS });
    mockApi("QUERY", "/me/auctions", () => pageResponse([createAuction()]));
    await renderApp("/me/histories/created");

    const title = await screen.findByRole("link", { name: "木の椅子" });
    expect(title.getAttribute("href")).toBe("/auctions/auction-1");
    expect(screen.getByRole("link", { name: "出品履歴", current: "page" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "入札履歴" }).getAttribute("href")).toBe(
      "/me/histories/bids",
    );
    expect(screen.getByRole("link", { name: "決済履歴" }).getAttribute("href")).toBe(
      "/me/histories/settlements",
    );
    expect(document.querySelector('main a[href="/auctions/new"]')).not.toBeNull();
  });

  it("ページはURLに残し、1ページ目では省く", async () => {
    mockAuth({ accounts: ACCOUNTS });
    const calls = mockApi("QUERY", "/me/auctions", ({ body }) =>
      (body as { page?: number }).page === 2
        ? pageResponse([createAuction({ title: "古い机" })], { page: 2, hasPrevious: true })
        : pageResponse([createAuction()], { hasNext: true }),
    );
    const { user, router } = await renderApp("/me/histories/created");

    await user.click(await screen.findByRole("button", { name: "次のページ" }));
    expect(await screen.findByRole("link", { name: "古い机" })).toBeTruthy();
    expect(router.state.location.href).toBe("/me/histories/created?page=2");

    await user.click(screen.getByRole("button", { name: "前のページ" }));
    await waitFor(() => expect(router.state.location.href).toBe("/me/histories/created"));
    expect(calls.map(({ body }) => body)).toEqual([{}, { page: 2 }]);
  });

  it("0件と取得の失敗を区別する", async () => {
    mockAuth({ accounts: ACCOUNTS });
    let isRecovered = false;
    mockApi("QUERY", "/me/auctions", () =>
      isRecovered
        ? pageResponse([])
        : problemResponse(429, "RATE_LIMITED", { headers: { "Retry-After": "30" } }),
    );
    const { user } = await renderApp("/me/histories/created");

    expect((await screen.findByRole("alert")).textContent).toContain("30秒後");
    expect(screen.queryByText("出品したオークションはありません。")).toBeNull();
    isRecovered = true;
    await user.click(screen.getByRole("button", { name: "再読み込み" }));
    expect(await screen.findByText("出品したオークションはありません。")).toBeTruthy();
  });

  it("出品した直後は、件数を案内してフォーカスを移す", async () => {
    mockAuth({ accounts: ACCOUNTS });
    mockApi("QUERY", "/me/auctions", () => pageResponse([createAuction()]));
    const { router } = await renderApp("/help");
    await router.navigate({ to: "/me/histories/created", state: { createdAuctionCount: 3 } });

    const notice = (await screen.findByText("3件を出品しました。")).closest('[role="status"]');
    await waitFor(() => expect(document.activeElement).toBe(notice));
  });

  it("未ログインでは、APIを呼ばずにログインを案内する", async () => {
    mockAuth();
    const calls = mockApi("QUERY", "/me/auctions", () => pageResponse([]));
    await renderApp("/me/histories/created");

    expect(await screen.findByText("この画面を使うには、ログインしてください。")).toBeTruthy();
    expect(calls).toHaveLength(0);
  });
});

function createAuction(overrides: object = {}) {
  return {
    auctionId: "auction-1",
    title: "木の椅子",
    descriptionSummary: null,
    seller: { userId: "user-a", name: "青葉" },
    status: "CLOSING",
    startsAt: "2026-01-01T00:00:00.000Z",
    endsAt: "2026-01-02T00:00:00.000Z",
    quantity: 2,
    components: [
      { evaluationCriterionId: "criterion-1", name: "環境保全", weight: 1, minimumUnit: "1" },
    ],
    currentPrice: "1200",
    hasBuyNowPrice: false,
    isWatched: false,
    ...overrides,
  };
}
