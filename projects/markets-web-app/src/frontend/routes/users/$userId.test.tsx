import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import type { ReceivedReview, UserProfile } from "../../../shared/contracts/users.ts";
import {
  dataResponse,
  mockApi,
  pageResponse,
  problemResponse,
} from "../../test/support/mock-api.ts";
import { mockAuth } from "../../test/support/mock-auth.ts";
import { renderApp } from "../../test/support/render-app.tsx";

function mockProfile(overrides: Partial<UserProfile> = {}) {
  mockApi("QUERY", "/users/user-b", () =>
    dataResponse({
      userId: "user-b",
      name: "凛",
      averageRating: 4,
      reviewCount: 21,
      blackCount: 2,
      verifiedAccounts: [],
      externalAccounts: [],
      ...overrides,
    }),
  );
}

describe("公開プロフィール", () => {
  it("未ログインでも、評価の平均・件数・ブラックカウント・受けた評価を見られる", async () => {
    mockAuth();
    mockProfile();
    mockApi("QUERY", "/users/user-b/reviews", ({ body }) =>
      (body as { page?: number }).page === 2
        ? pageResponse([createReview({ comment: "2ページ目の評価" })], {
            page: 2,
            hasPrevious: true,
          })
        : pageResponse([createReview()], { hasNext: true }),
    );
    const { user, router } = await renderApp("/users/user-b");

    expect(await screen.findByRole("heading", { level: 1, name: "凛" })).toBeTruthy();
    const main = screen.getByRole("main").textContent;
    for (const text of ["user-b", "4.0", "21件", "2回"]) expect(main).toContain(text);

    const review = (await screen.findByText("すばやい発送でした")).closest("li")!;
    expect(review.textContent).toContain("星5");
    expect(within(review).getByRole("link", { name: "健" }).getAttribute("href")).toBe(
      "/users/user-c",
    );
    expect(within(review).getByRole("link", { name: "木の椅子" }).getAttribute("href")).toBe(
      "/auctions/auction-1",
    );
    expect(screen.queryByRole("link", { name: "プロフィールを編集" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "次のページ" }));
    expect(await screen.findByText("2ページ目の評価")).toBeTruthy();
    expect(router.state.location.href).toBe("/users/user-b?page=2");
  });

  it("評価がなければ「評価なし」と示し、本人には編集への導線を出す", async () => {
    mockAuth({ accounts: [{ userId: "user-b", name: "凛" }] });
    mockProfile({ averageRating: null, reviewCount: 0 });
    mockApi("QUERY", "/users/user-b/reviews", () => pageResponse([]));
    await renderApp("/users/user-b");

    expect(await screen.findByText("評価なし")).toBeTruthy();
    expect(screen.getByText("外部アカウントはありません。")).toBeTruthy();
    const edit = await screen.findByRole("link", { name: "プロフィールを編集" });
    expect(edit.getAttribute("href")).toBe("/settings");
  });

  it("確認済みと申告の外部アカウントを区別し、httpsのURLだけをリンクにする", async () => {
    const verifiedAt = "2026-01-02T00:00:00.000Z";
    mockAuth();
    mockProfile({
      verifiedAccounts: [
        { service: "github", accountName: "rin", url: "https://github.com/rin", verifiedAt },
        { service: null, accountName: null, url: "http://rin.example/", verifiedAt },
        { service: "mastodon", accountName: "悪い名前", url: "javascript:alert(1)", verifiedAt },
        { service: "other", accountName: null, url: null, verifiedAt },
      ],
      externalAccounts: [{ service: "メルカリ", accountName: "rin-shop" }],
    });
    mockApi("QUERY", "/users/user-b/reviews", () => pageResponse([]));
    await renderApp("/users/user-b");

    const github = await screen.findByRole("link", { name: "rin" });
    expect(github.getAttribute("href")).toBe("https://github.com/rin");
    const items = within(github.closest("ul")!).getAllByRole("listitem");
    expect(items).toHaveLength(5);
    expect(items[0]!.textContent).toContain("Accountsで確認済み");
    expect(items[0]!.textContent).toContain("2026/01/02 09:00");
    expect(items[1]!.textContent).toContain("不明なサービス");
    expect(items[1]!.textContent).toContain("http://rin.example/");
    expect(items[3]!.textContent).toContain("名前なし");
    expect(items[4]!.textContent).toContain("本人の申告");
    for (const item of items.slice(1)) expect(within(item).queryByRole("link")).toBeNull();
  });

  it("退会した利用者と存在しない利用者は、見つからないことを示す", async () => {
    mockAuth();
    mockApi("QUERY", "/users/user-b", () => problemResponse(404, "RESOURCE_NOT_FOUND"));
    mockApi("QUERY", "/users/user-b/reviews", () => problemResponse(404, "RESOURCE_NOT_FOUND"));
    await renderApp("/users/user-b");

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("見つかりませんでした。"),
    );
  });
});

function createReview(overrides: Partial<ReceivedReview> = {}): ReceivedReview {
  return {
    reviewer: { userId: "user-c", name: "健" },
    auctionId: "auction-1",
    auctionTitle: "木の椅子",
    rating: 5,
    comment: "すばやい発送でした",
    updatedAt: "2026-01-03T00:00:00.000Z",
    ...overrides,
  };
}
