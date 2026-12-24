import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { setLanguage } from "../../../i18n/language.ts";
import {
  dataResponse,
  mockApi,
  pageResponse,
  problemResponse,
} from "../../../test/support/mock-api.ts";
import { mockAuctionEvents } from "../../../test/support/mock-auction.ts";
import { mockAuth } from "../../../test/support/mock-auth.ts";
import { renderApp } from "../../../test/support/render-app.tsx";

describe("開始前の編集", () => {
  it("変えた項目だけを、確認してから保存する", async () => {
    mockAuction();
    const updates = mockApi("PATCH", "/auctions/auction-1", () =>
      dataResponse({ auctionId: "auction-1", version: 8 }),
    );
    const { user, router } = await renderApp("/auctions/auction-1/edit");

    const title = await screen.findByLabelText<HTMLInputElement>("商品名");
    expect(title.value).toBe("木の椅子");
    expect(getValue("説明（任意）")).toBe("郵送します。");
    expect(getValue("参考URL（任意）")).toBe("https://example.com/a");
    expect(getValue("販売数量")).toBe("3");
    expect(getValue("開始")).toBe("2098-12-25T10:00:30");
    expect(getValue("終了")).toBe("2099-01-01T10:00");
    expect(getValue("即決価格（任意）")).toBe("100");
    expect(getValue("延長の回数")).toBe("3");
    expect(screen.getByText("基本パッケージ")).toBeTruthy();
    expect(screen.getByText("環境保全")).toBeTruthy();

    await user.clear(title);
    await user.type(title, "樫の椅子");
    await user.clear(screen.getByLabelText("説明（任意）"));
    fireEvent.change(screen.getByLabelText("終了"), { target: { value: "2099-01-02T10:00" } });
    for (const label of ["残り秒数", "延長する秒数", "延長の回数"]) {
      await user.clear(screen.getByLabelText(label));
    }
    await user.click(screen.getByRole("button", { name: "確認する" }));

    const review = within(await screen.findByRole("region", { name: "内容の確認" }));
    expect(review.getByText("樫の椅子")).toBeTruthy();
    expect(review.getByText("7日23時間59分30秒間")).toBeTruthy();
    expect(review.getByText(/説明が空です。/)).toBeTruthy();
    expect(review.getByText("環境保全")).toBeTruthy();
    await user.click(review.getByRole("button", { name: "変更を保存する" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/auctions/auction-1"));
    expect(router.state.location.state).toMatchObject({ isAuctionUpdated: true });
    expect(updates[0]!.body).toEqual({
      expectedVersion: 7,
      title: "樫の椅子",
      description: null,
      endsAt: "2099-01-02T01:00:00.000Z",
      extensionThresholdSeconds: null,
      extensionDurationSeconds: null,
      maxExtensions: null,
    });
  });

  it("即決価格を、保存済みの入札の単位の倍数に限る", async () => {
    mockAuction();
    const { user } = await renderApp("/auctions/auction-1/edit");

    const price = await screen.findByLabelText("即決価格（任意）");
    await user.clear(price);
    await user.type(price, "101");
    await user.click(screen.getByRole("button", { name: "確認する" }));
    expect(await screen.findByText("入札の単位の倍数にしてください。")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "内容の確認" })).toBeNull();
  });

  it("入札に使うポイントを、名義を選んで指定し直す", async () => {
    mockAuction();
    const updates = mockApi("PATCH", "/auctions/auction-1", () =>
      problemResponse(422, "VALIDATION_FAILED", {
        errors: [
          {
            field: "buyNowPrice",
            code: "PRICE_NOT_MULTIPLE_OF_TICK",
            message: "",
            packageTick: "30",
          },
        ],
      }),
    );
    const { user } = await renderApp("/auctions/auction-1/edit");

    await user.click(await screen.findByRole("button", { name: "指定し直す" }));
    const search = await screen.findByRole("button", { name: "検索" });
    // 押したボタンが消えても、続きの欄から操作できる。
    await user.tab();
    expect(document.activeElement?.textContent).toContain("points-user-1");
    await user.click(search);
    await user.click(await screen.findByRole("button", { name: "教育を追加" }));
    await user.click(screen.getByRole("button", { name: "確認する" }));
    const review = within(await screen.findByRole("region", { name: "内容の確認" }));
    expect(review.getByText("教育")).toBeTruthy();
    expect(review.getByText(/points-user-1/)).toBeTruthy();
    await user.click(review.getByRole("button", { name: "変更を保存する" }));

    await screen.findByText(
      "即決価格（任意） / 入札の単位の倍数にしてください。入札の単位は30です。",
    );
    expect(updates[0]!.body).toEqual({
      expectedVersion: 7,
      pointsConnectionId: "connection-1",
      pointPackages: [],
      evaluationCriteria: [{ evaluationCriterionId: "criterion-2", weight: 1 }],
    });
  });

  it("保存する前に内容が更新されていたら、最新の内容を読み込める", async () => {
    let version = 7;
    mockAuction(() => ({ version, title: version === 7 ? "木の椅子" : "更新された椅子" }));
    mockApi("PATCH", "/auctions/auction-1", () => {
      version = 8;
      return problemResponse(409, "VERSION_CONFLICT");
    });
    const { user } = await renderApp("/auctions/auction-1/edit");

    await user.type(await screen.findByLabelText("商品名"), "2");
    await user.click(screen.getByRole("button", { name: "確認する" }));
    await user.click(await screen.findByRole("button", { name: "変更を保存する" }));
    await user.click(await screen.findByRole("button", { name: "最新の内容を読み込む" }));
    await waitFor(() => expect(getValue("商品名")).toBe("更新された椅子"));
  });

  it.each([
    ["作成者でない人", { seller: { userId: "user-b", name: "緑川" } }, "権限がありません"],
    ["開始した後", { status: "OPEN" }, "すでに始まっています"],
    ["開始の時刻を過ぎた後", { startsAt: "2020-01-01T00:00:00.000Z" }, "すでに始まっています"],
    ["取り消した後", { status: "CANCELLED" }, "取り消されました"],
  ])("%sは、編集できない理由を示す", async (_, overrides, message) => {
    mockAuction(() => overrides);
    await renderApp("/auctions/auction-1/edit");
    expect(await screen.findByText(new RegExp(message))).toBeTruthy();
    expect(screen.queryByLabelText("商品名")).toBeNull();
  });

  it("見つからない出品を示す", async () => {
    mockAuction();
    mockApi("QUERY", "/auctions/auction-1", () => problemResponse(404, "RESOURCE_NOT_FOUND"));
    await renderApp("/auctions/auction-1/edit");
    expect((await screen.findByRole("alert")).textContent).toContain("見つかりませんでした。");
  });

  it("言語を切り替えても入力を保ち、離れる前に破棄を確かめる", async () => {
    mockAuction();
    const { user } = await renderApp("/auctions/auction-1/edit");
    await user.type(await screen.findByLabelText("商品名"), "2");
    setLanguage("en");
    await waitFor(() => expect(getValue("Title")).toBe("木の椅子2"));
    await user.click(screen.getByRole("link", { name: "Auction details" }));
    expect(await screen.findByRole("alertdialog", { name: "Discard your input?" })).toBeTruthy();
  });
});

// --------------------------------------------------

/** 作成者としてログインし、開始前のオークションを用意する。 */
function mockAuction(override: () => object = () => ({})) {
  mockAuth({ accounts: [{ userId: "user-a", name: "青葉" }] });
  // 保存した後に開く詳細の画面が使う。
  mockAuctionEvents();
  mockApi("QUERY", "/auctions/auction-1/bids", () => pageResponse([]));
  mockApi("QUERY", "/auctions/auction-1", () =>
    dataResponse({
      auctionId: "auction-1",
      title: "木の椅子",
      description: "郵送します。",
      externalUrls: ["https://example.com/a"],
      seller: { userId: "user-a", name: "青葉" },
      providerId: "points-standard",
      providerDisplayName: "Freeism Points",
      status: "SCHEDULED",
      version: 7,
      startsAt: "2098-12-25T01:00:30.000Z",
      endsAt: "2099-01-01T01:00:00.000Z",
      extensionThresholdSeconds: 300,
      extensionDurationSeconds: 60,
      maxExtensions: 3,
      extensionCount: 0,
      packageNames: ["基本パッケージ"],
      components: [
        { evaluationCriterionId: "criterion-1", name: "環境保全", weight: 1, minimumUnit: "2.5" },
      ],
      packageTick: "2.5",
      currentPrice: "0",
      buyNowPrice: "100",
      quantity: 3,
      remainingQuantity: 3,
      buyNowPending: false,
      bidders: [],
      viewer: { autoBidMaxTickCount: null, pointsConnectionId: null, isWatched: false },
      ...override(),
    }),
  );
  mockApi("QUERY", "/me/points-connections", () =>
    dataResponse([
      {
        pointsConnectionId: "connection-1",
        providerId: "points-standard",
        providerDisplayName: "Freeism Points",
        pointsUserId: "points-user-1",
        isActive: true,
      },
    ]),
  );
  mockApi("QUERY", "/points-providers", () =>
    dataResponse([
      {
        providerId: "points-standard",
        providerDisplayName: "Freeism Points",
        acceptsNewAuctions: true,
      },
    ]),
  );
  mockApi("QUERY", "/me/points-connections/:id/search", () =>
    pageResponse([
      {
        type: "EVALUATION_CRITERION",
        id: "criterion-2",
        name: "教育",
        isPublic: true,
        status: "ACTIVE",
        editable: false,
        description: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        minimumUnit: "1",
        transferEnabled: true,
        exchangeEnabled: true,
        buyNowEnabled: true,
        autoDistributionMode: null,
      },
    ]),
  );
}

function getValue(label: string): string {
  return screen.getByLabelText<HTMLInputElement>(label).value;
}
