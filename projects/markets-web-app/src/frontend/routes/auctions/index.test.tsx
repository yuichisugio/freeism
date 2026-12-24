import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { setLanguage } from "../../i18n/language.ts";
import { mockApi, mockRoute, pageResponse, problemResponse } from "../../test/support/mock-api.ts";
import { mockAuth } from "../../test/support/mock-auth.ts";
import { renderApp } from "../../test/support/render-app.tsx";

const ACCOUNTS = [{ userId: "user-a", name: "青葉" }];

describe("オークションの一覧", () => {
  it("未ログインでも、カードの内容を表示する", async () => {
    mockAuth();
    const calls = mockApi("QUERY", "/auctions", () => pageResponse([createAuction()]));
    await renderApp("/auctions");

    const title = await screen.findByRole("heading", { level: 2, name: "木の椅子" });
    const card = within(title.closest("li")!);
    expect(card.getByRole("link", { name: "木の椅子" }).getAttribute("href")).toBe(
      "/auctions/auction-1",
    );
    expect(card.getByText("座面を張り替えた椅子です。")).toBeTruthy();
    expect(card.getByText("緑川")).toBeTruthy();
    expect(card.getByText("開催中")).toBeTruthy();
    expect(card.getByText("3個")).toBeTruthy();
    expect(card.getByText("1,200.5")).toBeTruthy();
    expect(card.getByText("即決あり")).toBeTruthy();
    expect(card.getByText("環境保全")).toBeTruthy();
    expect(card.getByText("criterion-private")).toBeTruthy();
    expect(calls[0]!.body).toEqual({ page: 1 });
    expect(within(screen.getByRole("main")).queryByRole("link", { name: "出品" })).toBeNull();
  });

  it("URLの条件を復元し、すべての条件を組み合わせて取得する", async () => {
    mockAuth({ accounts: ACCOUNTS });
    const calls = mockApi("QUERY", "/auctions", () => pageResponse([createAuction()]));
    await renderApp(
      "/auctions?q=100&status=OPEN&status=CLOSING&startsFrom=2026-12-25&startsTo=2026-12-26" +
        "&endsFrom=2027-01-01&endsTo=2027-01-02&criterion=criterion-1&criterion=2" +
        "&priceMin=10&priceMax=20.50&watched=true&page=2",
    );

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.body).toEqual({
      q: "100",
      statuses: ["OPEN", "CLOSING"],
      startsFrom: "2026-12-24T15:00:00.000Z",
      startsTo: "2026-12-26T14:59:59.999Z",
      endsFrom: "2026-12-31T15:00:00.000Z",
      endsTo: "2027-01-02T14:59:59.999Z",
      evaluationCriterionIds: ["criterion-1", "2"],
      currentPriceMin: "10",
      currentPriceMax: "20.50",
      watchedOnly: true,
      page: 2,
    });
    expect(getInput("検索語").value).toBe("100");
    expect(screen.getByRole("button", { name: "開催中", pressed: true })).toBeTruthy();
    expect(screen.getByRole("button", { name: "開始前", pressed: false })).toBeTruthy();
    expect(getInput("開始（から）").value).toBe("2026-12-25");
    expect(getInput("現在価格（以下）").value).toBe("20.50");
    expect(getInput("評価軸のID（複数はカンマ区切り）").value).toBe("criterion-1, 2");
    expect(getInput("ウォッチリストだけ").checked).toBe(true);
  });

  it("検索するとURLに条件を書き、1ページ目から取得する", async () => {
    mockAuth();
    const calls = mockApi("QUERY", "/auctions", () => pageResponse([], { page: 1 }));
    const { user, router } = await renderApp("/auctions?status=OPEN&page=3");

    await user.type(await screen.findByRole("searchbox", { name: "検索語" }), " 椅子 ");
    expect(calls).toHaveLength(1);
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(calls.at(-1)!.body).toEqual({ q: "椅子", statuses: ["OPEN"], page: 1 }),
    );
    expect(decodeURIComponent(router.state.location.searchStr)).toBe("?q=椅子&status=OPEN");
    expect(calls).toHaveLength(2);
  });

  it("絞り込みの誤りを示し、直してから取得する", async () => {
    mockAuth();
    const calls = mockApi("QUERY", "/auctions", () => pageResponse([]));
    const { user, router } = await renderApp("/auctions");

    await user.click(await screen.findByRole("button", { name: "絞り込み", expanded: false }));
    expect(screen.queryByRole("checkbox", { name: "ウォッチリストだけ" })).toBeNull();
    await user.type(getInput("現在価格（以上）"), "1.23456");
    await user.type(getInput("評価軸のID（複数はカンマ区切り）"), "criterion-1, criterion-2");
    await user.click(screen.getByRole("button", { name: "絞り込む" }));
    expect(await screen.findByText("0以上の数を、小数4桁までで入力してください。")).toBeTruthy();
    expect(calls).toHaveLength(1);

    await user.clear(getInput("現在価格（以上）"));
    await user.type(getInput("現在価格（以上）"), "5");
    await user.click(screen.getByRole("button", { name: "絞り込む" }));
    await waitFor(() =>
      expect(calls.at(-1)!.body).toEqual({
        evaluationCriterionIds: ["criterion-1", "criterion-2"],
        currentPriceMin: "5",
        page: 1,
      }),
    );

    await user.click(screen.getByRole("button", { name: "条件を消す" }));
    await waitFor(() => expect(router.state.location.searchStr).toBe(""));
    expect(getInput("現在価格（以上）").value).toBe("");
  });

  it("検索欄から検索しても、閉じた絞り込みに誤りがあれば、開いて誤りの欄へ移る", async () => {
    mockAuth();
    const calls = mockApi("QUERY", "/auctions", () => pageResponse([]));
    const { user } = await renderApp("/auctions");

    await user.click(await screen.findByRole("button", { name: "絞り込み", expanded: false }));
    await user.type(getInput("現在価格（以下）"), "1.23456");
    await user.click(screen.getByRole("button", { name: "絞り込み", expanded: true }));
    await user.click(screen.getByRole("button", { name: "検索" }));

    await screen.findByRole("button", { name: "絞り込み", expanded: true });
    expect(await screen.findByText("0以上の数を、小数4桁までで入力してください。")).toBeTruthy();
    expect(document.activeElement).toBe(getInput("現在価格（以下）"));
    expect(calls).toHaveLength(1);
  });

  it("状態を選び直すと、1ページ目へ戻る", async () => {
    mockAuth();
    mockApi("QUERY", "/auctions", () => pageResponse([]));
    const { user, router } = await renderApp("/auctions?q=chair&page=3");

    await user.click(await screen.findByRole("button", { name: "開催中" }));
    await waitFor(() => expect(router.state.location.searchStr).toBe("?q=chair&status=OPEN"));
  });

  it("状態を複数選び、「すべて」で外す", async () => {
    mockAuth();
    mockApi("QUERY", "/auctions", () => pageResponse([]));
    const { user, router } = await renderApp("/auctions");

    await screen.findByRole("button", { name: "すべて", pressed: true });
    await user.click(screen.getByRole("button", { name: "開始前" }));
    await user.click(await screen.findByRole("button", { name: "取消" }));
    await waitFor(() =>
      expect(router.state.location.searchStr).toBe("?status=SCHEDULED&status=CANCELLED"),
    );
    await user.click(screen.getByRole("button", { name: "すべて" }));
    await waitFor(() => expect(router.state.location.searchStr).toBe(""));
  });

  it("条件を保ったまま次のページを開き、言語を切り替えても保つ", async () => {
    mockAuth();
    const calls = mockApi("QUERY", "/auctions", ({ body }) => {
      const { page } = body as { page: number };
      return pageResponse([createAuction({ title: `${page}ページ目の出品` })], {
        page,
        hasPrevious: page > 1,
        hasNext: page === 1,
      });
    });
    const { user, router } = await renderApp("/auctions?q=chair");

    await screen.findByText("1ページ目の出品");
    await user.click(screen.getByRole("button", { name: "次のページ" }));
    expect(await screen.findByText("2ページ目の出品")).toBeTruthy();
    expect(calls.at(-1)!.body).toEqual({ q: "chair", page: 2 });

    setLanguage("en");
    expect(await screen.findByText("Page 2")).toBeTruthy();
    expect(router.state.location.searchStr).toBe("?q=chair&page=2");
    await user.click(screen.getByRole("button", { name: "Previous page" }));
    await waitFor(() => expect(router.state.location.searchStr).toBe("?q=chair"));
  });

  it("0件と、取得の失敗を区別する", async () => {
    mockAuth();
    let isLimited = true;
    mockApi("QUERY", "/auctions", () =>
      isLimited
        ? problemResponse(429, "RATE_LIMITED", { headers: { "Retry-After": "30" } })
        : pageResponse([]),
    );
    const { user } = await renderApp("/auctions");

    const failure = await screen.findByRole("alert");
    expect(failure.textContent).toContain("30秒後にやり直してください。");
    expect(failure.textContent).toContain("req_test");
    expect(screen.queryByText("該当するオークションはありません。")).toBeNull();
    isLimited = false;
    await user.click(screen.getByRole("button", { name: "再読み込み" }));
    expect(await screen.findByText("該当するオークションはありません。")).toBeTruthy();
  });

  it("ウォッチリストだけの一覧は、未ログインではログインを案内する", async () => {
    mockAuth();
    const calls = mockApi("QUERY", "/auctions", () => pageResponse([]));
    const { user } = await renderApp("/auctions?watched=true");

    await screen.findByText("ウォッチリストを見るには、ログインしてください。");
    await user.click(within(screen.getByRole("main")).getByRole("button", { name: "ログイン" }));
    expect(await screen.findByRole("dialog", { name: "ログイン" })).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it("ウォッチリストだけの一覧は、ログインの状態を確かめられなければ、再読み込みを案内する", async () => {
    mockAuth();
    mockRoute("GET", "/api/auth/get-session", () => new Response(null, { status: 500 }));
    mockApi("QUERY", "/auctions", () => pageResponse([createAuction({ isWatched: true })]));
    const { user } = await renderApp("/auctions?watched=true");

    const reload = await screen.findByRole("button", { name: "再読み込み" });
    mockAuth({ accounts: ACCOUNTS });
    await user.click(reload);
    expect(await screen.findByRole("link", { name: "木の椅子" })).toBeTruthy();
  });

  it("ウォッチリストだけの一覧で星を外し、カードが消えても、フォーカスを一覧に残す", async () => {
    mockAuth({ accounts: ACCOUNTS });
    let isWatched = true;
    mockApi("QUERY", "/auctions", () =>
      pageResponse(isWatched ? [createAuction({ isWatched })] : []),
    );
    mockApi("DELETE", "/me/watchlist/auction-1", () => {
      isWatched = false;
      return new Response(null, { status: 204 });
    });
    const { user } = await renderApp("/auctions?watched=true");

    await user.click(
      await screen.findByRole("button", { name: "「木の椅子」をウォッチリストに入れる" }),
    );
    await screen.findByText("該当するオークションはありません。");
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "オークション" }));
  });

  it("ログイン中は、出品の入口と、ウォッチリストの状態を表示する", async () => {
    mockAuth({ accounts: ACCOUNTS });
    mockApi("QUERY", "/auctions", () => pageResponse([createAuction({ isWatched: true })]));
    await renderApp("/auctions");

    expect(
      await screen.findByRole("button", {
        name: "「木の椅子」をウォッチリストに入れる",
        pressed: true,
      }),
    ).toBeTruthy();
    expect(
      within(screen.getByRole("main")).getByRole("link", { name: "出品" }).getAttribute("href"),
    ).toBe("/auctions/new");
  });
});

function getInput(name: string) {
  return screen.getByLabelText<HTMLInputElement>(name);
}

function createAuction(overrides: object = {}) {
  return {
    auctionId: "auction-1",
    title: "木の椅子",
    descriptionSummary: "座面を張り替えた椅子です。",
    seller: { userId: "user-b", name: "緑川" },
    status: "OPEN",
    startsAt: "2026-12-01T00:00:00.000Z",
    endsAt: "2099-01-01T00:00:00.000Z",
    quantity: 3,
    components: [
      { evaluationCriterionId: "criterion-1", name: "環境保全", weight: 3 },
      { evaluationCriterionId: "criterion-private", name: null, weight: 2 },
    ],
    currentPrice: "1200.5",
    hasBuyNowPrice: true,
    isWatched: null,
    ...overrides,
  };
}
