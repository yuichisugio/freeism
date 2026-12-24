import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, screen, waitFor, within } from "@testing-library/react";
import { ws } from "msw/ws";
import { describe, expect, it, vi } from "vite-plus/test";

import { dataResponse, mockApi, pageResponse, server } from "../test/support/mock-api.ts";
import { createAuction, createBid, mockAuction, VIEWER } from "../test/support/mock-auction.ts";
import { mockAuth } from "../test/support/mock-auth.ts";
import { renderApp } from "../test/support/render-app.tsx";
import { useAuctionUpdates } from "./auction-updates.ts";

const FIRST_BID = createBid({ reachedSequence: 1, priceTickCount: "5", quantity: 3 });
const AUCTION = createAuction({
  version: 5,
  currentPrice: "50",
  buyNowPrice: "200",
  bidders: [{ userId: "user-b", name: "若葉", priceTickCount: "5", quantity: 3 }],
});

/** 70で3個の入札。 */
const SECOND_BID = {
  userId: "user-c",
  name: "紅葉",
  reachedSequence: 2,
  priceTickCount: "7",
  quantity: 3,
  bidType: "AUTO" as const,
};
const EXTENSION = {
  eventType: "EXTENDED",
  endsAt: "2099-07-02T15:30:00.000Z",
  extensionCount: 1,
};

/** ログインして開き、接続が開いた直後の取り直しが終わるまで待つ。 */
async function openLiveAuction() {
  mockAuth({ accounts: [VIEWER] });
  const mock = mockAuction({ auction: AUCTION, bids: [FIRST_BID] });
  const app = await renderApp("/auctions/auction-1");
  await waitFor(() => expect(mock.auctionCalls.length).toBeGreaterThanOrEqual(2));
  await screen.findByRole("table", { name: "入札履歴" });
  await settle();
  return { ...mock, ...app };
}

/** 応答とイベントの反映を待つ。 */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));

const readDetail = (term: string) =>
  screen.getByText(term, { selector: "dt" }).nextElementSibling!.textContent;
const readRows = (table: string) =>
  within(screen.getByRole("table", { name: table }))
    .getAllByRole("row")
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole("cell")
        .map((cell) => cell.textContent.trim())
        .join("|"),
    );

describe("リアルタイム配信", () => {
  it("入札を、順位・現在価格・入札履歴へ反映する", async () => {
    const { events, auctionCalls } = await openLiveAuction();
    const callCount = auctionCalls.length;
    events.send(6, { eventType: "BID", ...SECOND_BID }, "2026-07-02T03:00:00.000Z");

    await waitFor(() => expect(readDetail("現在価格（1個）")).toBe("70"));
    expect(readRows("暫定の順位")).toEqual([
      expect.stringMatching(/^1\|.*紅葉\|70\|3\|3$/),
      expect.stringMatching(/^2\|.*若葉\|50\|3\|0$/),
    ]);
    expect(readRows("入札履歴")).toEqual([
      expect.stringMatching(/^2026\/07\/02 12:00 .*紅葉\|70\|3\|自動$/),
      expect.stringMatching(/若葉/),
    ]);
    expect(auctionCalls).toHaveLength(callCount);
  });

  it("同じversionの複数の変更を、すべて反映する", async () => {
    const { events } = await openLiveAuction();
    events.send(6, { eventType: "BID", ...SECOND_BID });
    events.send(6, EXTENSION);
    await waitFor(() => expect(readDetail("残り時間")).toContain("2099/07/03 00:30"));
    expect(readDetail("現在価格（1個）")).toBe("70");
  });

  it("状態と残り数量の変更を反映する", async () => {
    const { events } = await openLiveAuction();
    events.send(6, { eventType: "QUANTITY_CHANGED", remainingQuantity: 2, buyNowPending: true });
    await screen.findByText("即時購入の結果が出るまで、入札と購入はできません。");
    expect(readDetail("残り数量")).toBe("2 / 3個");

    events.send(7, { eventType: "QUANTITY_CHANGED", remainingQuantity: 0, buyNowPending: false });
    events.send(7, { eventType: "STATUS_CHANGED", status: "CLOSING" });
    await screen.findByText("このオークションは終了しました。");
    expect(readDetail("現在価格（1個）")).toBe("200");
  });

  it("ほかの人の即時購入の結果を待つ間も、入力を保つ", async () => {
    const { events, user } = await openLiveAuction();
    await user.type(await screen.findByLabelText("自動入札の上限（任意）"), "900");
    events.send(6, { eventType: "QUANTITY_CHANGED", remainingQuantity: 2, buyNowPending: true });
    await screen.findByText("即時購入の結果が出るまで、入札と購入はできません。");
    events.send(7, { eventType: "QUANTITY_CHANGED", remainingQuantity: 3, buyNowPending: false });
    await screen.findByRole("button", { name: "確認する" });
    expect(screen.getByLabelText<HTMLInputElement>("自動入札の上限（任意）").value).toBe("900");
  });

  it("versionが2以上進んだら、現在の状態と入札履歴を取り直す", async () => {
    const { state, events } = await openLiveAuction();
    state.auction = { ...AUCTION, version: 7, currentPrice: "990" };
    state.bids = [createBid({ reachedSequence: 9, name: "取り直した人" })];
    events.send(7, { eventType: "STATUS_CHANGED", status: "OPEN" });
    await waitFor(() => expect(readDetail("現在価格（1個）")).toBe("990"));
    await waitFor(() =>
      expect(readRows("入札履歴")).toEqual([expect.stringContaining("取り直した人")]),
    );
  });

  it("取り直しの間の変更は、両方がそろってから、取り直したversionより新しい分だけを反映する", async () => {
    const { events } = await openLiveAuction();
    const { promise, resolve } = Promise.withResolvers<void>();
    // 取り直した状態は`version` 8で、入札履歴には7の入札までが入っている。
    mockApi("QUERY", "/auctions/auction-1", () =>
      dataResponse({ ...AUCTION, version: 8, currentPrice: "70" }),
    );
    mockApi("QUERY", "/auctions/auction-1/bids", async () => {
      await promise;
      return pageResponse([createBid(SECOND_BID)]);
    });
    events.send(7, { eventType: "BID", ...SECOND_BID });
    events.send(8, { eventType: "QUANTITY_CHANGED", remainingQuantity: 1, buyNowPending: true });
    events.send(9, { eventType: "BID", ...SECOND_BID, reachedSequence: 3, priceTickCount: "8" });
    events.send(9, EXTENSION);
    await settle();
    expect(readDetail("残り時間")).not.toContain("2099/07/03 00:30");

    resolve();
    await waitFor(() => expect(readDetail("残り時間")).toContain("2099/07/03 00:30"));
    expect(readDetail("残り数量")).toBe("3 / 3個");
    expect(readRows("入札履歴")).toEqual([
      expect.stringMatching(/紅葉\|80\|3\|自動$/),
      expect.stringMatching(/紅葉\|70\|3\|自動$/),
    ]);
  });

  it("切断されたら接続し直し、その間の変更を取り直す", async () => {
    const { state, events } = await openLiveAuction();
    state.auction = { ...AUCTION, version: 9, currentPrice: "120" };
    events.connections[0]!.close(1012);
    await waitFor(() => expect(readDetail("現在価格（1個）")).toBe("120"), { timeout: 4_000 });
    expect(events.connections).toHaveLength(2);
  });

  it("2ページ目では、表示中の入札履歴を動かさない", async () => {
    mockAuth({ accounts: [VIEWER] });
    const { events } = mockAuction({ auction: AUCTION });
    mockApi("QUERY", "/auctions/auction-1/bids", () =>
      pageResponse([FIRST_BID], { page: 2, hasPrevious: true }),
    );
    await renderApp("/auctions/auction-1?page=2");
    await waitFor(() => expect(events.connections).toHaveLength(1));
    await screen.findByRole("table", { name: "入札履歴" });
    await settle();
    events.send(6, { eventType: "BID", ...SECOND_BID });
    await waitFor(() => expect(readDetail("現在価格（1個）")).toBe("70"));
    expect(readRows("入札履歴")).toEqual([expect.stringContaining("若葉")]);
  });

  it("接続できない間は間隔を30秒まで延ばし、つながったら1秒に戻す", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    // 接続し直す時刻のゆらぎをなくす。
    vi.spyOn(Math, "random").mockReturnValue(1);
    try {
      const { events } = mockAuction();
      let isReachable = false;
      server.use(
        ws
          .link("ws://localhost:3001/api/v1/auctions/auction-1/events")
          .addEventListener("connection", ({ client }) => {
            if (!isReachable) client.close(1012);
          }),
      );
      const queryClient = new QueryClient();
      renderHook(() => useAuctionUpdates("auction-1", true), {
        wrapper: ({ children }) => (
          <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
        ),
      });
      await vi.advanceTimersByTimeAsync(0);
      let count = 1;
      const expectReconnectionAfter = async (seconds: number) => {
        await vi.advanceTimersByTimeAsync(seconds * 1_000 - 1);
        expect(events.connections).toHaveLength(count);
        count += 1;
        await vi.advanceTimersByTimeAsync(1);
        expect(events.connections).toHaveLength(count);
      };
      for (const seconds of [1, 2, 4, 8, 16, 30]) await expectReconnectionAfter(seconds);
      isReachable = true;
      await expectReconnectionAfter(30);
      events.connections.at(-1)!.close(1012);
      await vi.advanceTimersByTimeAsync(0);
      await expectReconnectionAfter(1);
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it.each(["CLOSING", "CANCELLED"] as const)("%sのオークションには接続しない", async (status) => {
    mockAuth({ accounts: [VIEWER] });
    const { events } = mockAuction({ auction: { ...AUCTION, status } });
    await renderApp("/auctions/auction-1");
    await screen.findByRole("button", { name: /アカウントのメニュー/ });
    await settle();
    expect(events.connections).toHaveLength(0);
  });

  it("終了したら、接続を閉じる", async () => {
    const { events } = await openLiveAuction();
    const closed = new Promise((resolve) => {
      events.connections[0]!.addEventListener("close", resolve);
    });
    events.send(6, { eventType: "STATUS_CHANGED", status: "CLOSING" });
    await closed;
    await screen.findByText("このオークションは終了しました。");
  });

  it("画面を離れたら、接続を閉じる", async () => {
    const { events, router } = await openLiveAuction();
    const closed = new Promise((resolve) => {
      events.connections[0]!.addEventListener("close", resolve);
    });
    await act(() => router.navigate({ to: "/help" }));
    await closed;
    expect(events.connections).toHaveLength(1);
  });
});
