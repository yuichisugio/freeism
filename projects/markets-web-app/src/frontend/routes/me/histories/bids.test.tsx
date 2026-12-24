import { screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { mockApi, pageResponse } from "../../../test/support/mock-api.ts";
import { mockAuth } from "../../../test/support/mock-auth.ts";
import { renderApp } from "../../../test/support/render-app.tsx";

const ACCOUNTS = [{ userId: "user-a", name: "青葉" }];

describe("入札履歴", () => {
  it("自分の現在の入札を、1個当たりの額と数量で表示する", async () => {
    mockAuth({ accounts: ACCOUNTS });
    mockApi("QUERY", "/me/bid-auctions", () =>
      pageResponse([
        {
          auctionId: "auction-1",
          title: "木の椅子",
          descriptionSummary: null,
          seller: { userId: "user-b", name: "凛" },
          status: "OPEN",
          startsAt: "2026-01-01T00:00:00.000Z",
          endsAt: "2099-01-02T00:00:00.000Z",
          quantity: 5,
          components: [
            { evaluationCriterionId: "criterion-1", name: "環境保全", weight: 1, minimumUnit: "1" },
          ],
          currentPrice: "1200",
          hasBuyNowPrice: false,
          isWatched: true,
          myBid: { price: "12345.5", quantity: 3 },
        },
      ]),
    );
    await renderApp("/me/histories/bids");

    expect((await screen.findByText(/自分の入札/)).textContent).toBe("自分の入札 12,345.5 × 3個");
    expect(screen.getByRole("link", { name: "入札履歴", current: "page" })).toBeTruthy();
  });

  it("入札がなければ、その旨を表示する", async () => {
    mockAuth({ accounts: ACCOUNTS });
    mockApi("QUERY", "/me/bid-auctions", () => pageResponse([]));
    await renderApp("/me/histories/bids");

    expect(await screen.findByText("入札したオークションはありません。")).toBeTruthy();
  });
});
