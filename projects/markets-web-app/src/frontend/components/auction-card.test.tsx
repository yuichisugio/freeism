import { screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import type { AuctionSummary } from "../../shared/contracts/auctions.ts";
import { mockAuth } from "../test/support/mock-auth.ts";
import { renderComponent } from "../test/support/render-app.tsx";
import { AuctionCard, AuctionCardList } from "./auction-card.tsx";
import { PageNavigation } from "./page-navigation.tsx";

const AUCTION: AuctionSummary = {
  auctionId: "auction-1",
  title: "翻訳の相談",
  descriptionSummary: null,
  seller: { userId: "user-a", name: "仮ユーザー" },
  status: "CLOSING",
  startsAt: "2026-07-01T00:00:00Z",
  endsAt: "2026-07-10T16:00:00Z",
  quantity: 1200,
  components: [
    { evaluationCriterionId: "criterion-1", name: "環境保全", weight: 3 },
    { evaluationCriterionId: "criterion-2", name: null, weight: 1 },
  ],
  currentPrice: "1284.5",
  hasBuyNowPrice: true,
  isWatched: null,
};

describe("AuctionCard", () => {
  it("詳細と出品者へのリンク、現地とUTCの日時、非公開の評価軸のIDを表示する", async () => {
    mockAuth();
    await renderComponent(
      <AuctionCardList>
        <AuctionCard auction={AUCTION} />
      </AuctionCardList>,
    );
    expect(screen.getByRole("link", { name: "翻訳の相談" }).getAttribute("href")).toBe(
      "/auctions/auction-1",
    );
    expect(screen.getByRole("link", { name: "仮ユーザー" }).getAttribute("href")).toBe(
      "/users/user-a",
    );
    const text = screen.getAllByRole("listitem")[0]!.textContent;
    for (const expected of [
      "1,200個",
      "1,284.5",
      "2026/07/11 01:00 (2026/07/10 16:00 UTC)",
      "環境保全 criterion-1 3",
      "criterion-2 1",
    ]) {
      expect(text).toContain(expected);
    }
    expect(screen.getAllByText("終了")).toHaveLength(1);
  });
});

describe("PageNavigation", () => {
  it("前後のページへ移り、ないページのボタンは押せない", async () => {
    mockAuth();
    const pages: number[] = [];
    const { user } = await renderComponent(
      <PageNavigation
        meta={{ page: 2, hasPrevious: true, hasNext: false }}
        onChange={(page) => pages.push(page)}
      />,
    );
    await user.click(screen.getByRole("button", { name: "前のページ" }));
    await user.click(screen.getByRole("button", { name: "次のページ" }));
    expect(pages).toEqual([1]);
    expect(screen.getByText("2ページ目")).toBeTruthy();
  });
});
