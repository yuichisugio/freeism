import { screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { dataResponse, mockApi, problemResponse } from "../../test/support/mock-api.ts";
import { mockAuth } from "../../test/support/mock-auth.ts";
import { renderApp } from "../../test/support/render-app.tsx";

const ACCOUNTS = [{ userId: "user-a", name: "青葉" }];

function mockClaim(isSeller: boolean) {
  mockAuth({ accounts: ACCOUNTS });
  mockApi("QUERY", "/claims/claim-1", () =>
    dataResponse({
      claimId: "claim-1",
      auctionId: "auction-1",
      auctionTitle: "木の椅子",
      sellerName: "凛",
      winnerName: "健",
      debitedAt: "2026-01-02T00:00:00.000Z",
      quantity: 2,
      isSeller,
    }),
  );
}

describe("落札証明の詳細", () => {
  it("自分の出品なら、有効であることと証明の内容を表示する", async () => {
    mockClaim(true);
    await renderApp("/claims/claim-1");

    expect(await screen.findByText("この証明コードは有効です。")).toBeTruthy();
    expect(screen.getByText("あなたの出品です。")).toBeTruthy();
    const main = screen.getByRole("main").textContent;
    for (const text of ["木の椅子", "auction-1", "凛", "健", "2026/01/02 09:00", "2個"]) {
      expect(main).toContain(text);
    }
    expect(screen.queryByText("あなたの出品ではありません")).toBeNull();
  });

  it("自分の出品でなければ、有効であることと並べて警告する", async () => {
    mockClaim(false);
    await renderApp("/claims/claim-1");

    expect(await screen.findByText("この証明コードは有効です。")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("あなたの出品ではありません");
    expect(screen.queryByText("あなたの出品です。")).toBeNull();
  });

  it("存在しなければ、見つからないことを示す", async () => {
    mockAuth({ accounts: ACCOUNTS });
    mockApi("QUERY", "/claims/claim-1", () => problemResponse(404, "RESOURCE_NOT_FOUND"));
    await renderApp("/claims/claim-1");

    expect((await screen.findByRole("alert")).textContent).toContain("見つかりませんでした。");
  });

  it("未ログインでは、ログインを案内する", async () => {
    mockAuth();
    const calls = mockApi("QUERY", "/claims/claim-1", () => dataResponse({}));
    await renderApp("/claims/claim-1");

    expect(await screen.findByText("この画面を使うには、ログインしてください。")).toBeTruthy();
    expect(calls).toHaveLength(0);
  });
});
