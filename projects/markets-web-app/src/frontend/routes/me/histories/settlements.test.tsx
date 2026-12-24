import { act, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import type { SettlementSummary } from "../../../../shared/contracts/settlements.ts";
import { setLanguage } from "../../../i18n/language.ts";
import { mockApi, pageResponse } from "../../../test/support/mock-api.ts";
import { mockAuth } from "../../../test/support/mock-auth.ts";
import { renderApp } from "../../../test/support/render-app.tsx";

const ACCOUNTS = [{ userId: "user-a", name: "青葉" }];

/** 1件だけの決済履歴を開き、その項目を返す。 */
async function openSettlement(overrides: Partial<SettlementSummary>) {
  mockAuth({ accounts: ACCOUNTS });
  mockApi("QUERY", "/me/settlements", () => pageResponse([createSummary(overrides)]));
  await renderApp("/me/histories/settlements");
  return (await screen.findByRole("heading", { level: 2, name: "木の椅子" })).closest("li")!;
}

describe("決済履歴", () => {
  it("落札した精算の内容と、精算の画面への導線を表示する", async () => {
    const item = await openSettlement({});

    for (const text of [
      "settlement-1",
      "auction-1",
      "凛",
      "確定",
      "落札しました",
      "1,200 × 2個",
      "終了時の精算",
      "環境保全",
      "criterion-secret",
      "2026/01/02 09:00",
    ]) {
      expect(item.textContent).toContain(text);
    }
    const link = within(item).getByRole("link", { name: "「木の椅子」の精算を見る" });
    expect(link.getAttribute("href")).toBe("/settlements/settlement-1");
  });

  it("出品者には、落札者の全員を表示する", async () => {
    const item = await openSettlement({
      seller: { userId: "user-a", name: "青葉" },
      isWinner: null,
      winners: [
        { userId: "user-b", name: "凛", quantity: 1, unitPrice: "1300" },
        { userId: "user-c", name: "健", quantity: 2, unitPrice: "1200" },
      ],
    });

    expect(item.textContent).toContain("1,300 × 1個");
    expect(within(item).getByRole("link", { name: "健" }).getAttribute("href")).toBe(
      "/users/user-c",
    );
    expect(item.textContent).not.toContain("落札しました");
  });

  it("残高不足で除かれた精算は、ブラックカウントに数えたことを示し、精算の画面へ導かない", async () => {
    const item = await openSettlement({
      isWinner: false,
      winners: [],
      canViewSettlement: false,
      myRejectionReason: "INSUFFICIENT_BALANCE",
    });

    expect(item.textContent).toContain("落札できませんでした");
    expect(item.textContent).toContain("残高不足");
    expect(item.textContent).toContain("ブラックカウントに数えました");
    expect(document.querySelector('a[href="/settlements/settlement-1"]')).toBeNull();
  });

  it("即時購入の残高不足は、ブラックカウントに触れない", async () => {
    const item = await openSettlement({
      isBuyNow: true,
      status: "FAILED_RESTORED",
      debitedAt: null,
      isWinner: null,
      winners: [],
      myRejectionReason: "INSUFFICIENT_BALANCE",
    });

    expect(item.textContent).toContain("即時購入");
    expect(item.textContent).toContain("不成立");
    expect(item.textContent).toContain("残高不足");
    expect(item.textContent).not.toContain("ブラックカウント");
    expect(item.textContent).not.toContain("落札できませんでした");
  });

  it("英語でも表示する", async () => {
    const item = await openSettlement({});
    act(() => setLanguage("en"));

    expect(item.textContent).toContain("You won");
    expect(screen.getByRole("heading", { level: 1, name: "Your settlements" })).toBeTruthy();
  });
});

function createSummary(overrides: Partial<SettlementSummary>): SettlementSummary {
  return {
    settlementId: "settlement-1",
    auctionId: "auction-1",
    auctionTitle: "木の椅子",
    isBuyNow: false,
    status: "SETTLED",
    debitedAt: "2026-01-02T00:00:00.000Z",
    seller: { userId: "user-b", name: "凛" },
    myRejectionReason: null,
    components: [
      { evaluationCriterionId: "criterion-1", name: "環境保全", weight: 2, minimumUnit: "1" },
      { evaluationCriterionId: "criterion-secret", name: null, weight: 1, minimumUnit: "1" },
    ],
    packageTick: "3",
    isWinner: true,
    winners: [{ userId: "user-a", name: "青葉", quantity: 2, unitPrice: "1200" }],
    canViewSettlement: true,
    ...overrides,
  };
}
