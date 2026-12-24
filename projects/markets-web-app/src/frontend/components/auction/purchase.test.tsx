import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse } from "msw/http";
import { expect, it } from "vite-plus/test";

import { dataResponse, mockApi, problemResponse } from "../../test/support/mock-api.ts";
import {
  createAuction,
  createConnection,
  mockAuction,
  VIEWER,
} from "../../test/support/mock-auction.ts";
import { mockAuth } from "../../test/support/mock-auth.ts";
import { renderApp } from "../../test/support/render-app.tsx";

async function openPurchase(
  auction: Parameters<typeof createAuction>[0],
  connections = [createConnection()],
) {
  mockAuth({ accounts: [VIEWER] });
  const mock = mockAuction({
    auction: createAuction({ buyNowPrice: "40", ...auction }),
    connections,
  });
  const { user } = await renderApp("/auctions/auction-1");
  await screen.findByRole("button", { name: "確認する" });
  const buy = async (quantity: string) => {
    // 入札の欄にも、同じ名前の項目がある。
    const input = screen.getAllByLabelText("数量").at(-1)!;
    await user.clear(input);
    await user.type(input, quantity);
    await user.click(screen.getByRole("button", { name: "即決価格で購入" }));
  };
  return { ...mock, user, buy };
}

it("単位の総数・必要額・全量の購入であることを確かめてから購入し、結果を表示する", async () => {
  const { state, events, user, buy } = await openPurchase({ currentPrice: "60" });
  let status = "DEBITING";
  mockApi("QUERY", "/settlements/settlement-1", () =>
    dataResponse({ settlementId: "settlement-1", status }),
  );
  const calls = mockApi("POST", "/auctions/auction-1/buy-now", () => {
    state.auction = { ...state.auction, version: 6, buyNowPending: true, remainingQuantity: 1 };
    return dataResponse({ settlementId: "settlement-1" }, 202);
  });

  await buy("2");
  const review = within(await screen.findByRole("region", { name: "購入の確認" }));
  expect(review.getByText("入札の単位の総数").nextElementSibling!.textContent).toBe("8");
  // 40の2個分を、3対2に分ける。
  await waitFor(() =>
    expect(
      review.getAllByRole("listitem").map((item) => item.querySelector("dd")!.textContent),
    ).toEqual(["48", "32"]),
  );
  expect(review.getByText(/すべて購入できるか、すべて不成立になるか/)).toBeTruthy();
  expect(review.queryByText(/今の入札と自動入札は残ります/)).toBeNull();
  await user.click(review.getByRole("button", { name: "購入を確定する" }));

  const waiting = await screen.findByText("購入を受け付けました。精算の結果を待っています。");
  const notice = waiting.closest<HTMLElement>("[role=status]")!;
  expect(within(notice).getByRole("link", { name: "精算を見る" }).getAttribute("href")).toBe(
    "/settlements/settlement-1",
  );
  expect(calls[0]!.body).toEqual({ quantity: 2, pointsConnectionId: "connection-1" });
  expect(calls[0]!.request.headers.get("Idempotency-Key")).toBeTruthy();
  await screen.findByText("即時購入の結果が出るまで、入札と購入はできません。");

  // 先に販売が再開し、その後で精算の結果が分かる。
  const balances = mockApi("QUERY", "/me/points-connections/connection-1/balances", () =>
    dataResponse([
      {
        evaluationCriterionId: "criterion-env",
        name: "環境保全",
        status: "ACTIVE",
        minimumUnit: "1",
        balance: "52",
      },
    ]),
  );
  status = "SETTLED";
  events.send(7, { eventType: "QUANTITY_CHANGED", remainingQuantity: 1, buyNowPending: false });
  await waitFor(() => expect(notice.textContent).toContain("購入が成立しました。"), {
    timeout: 7_000,
  });
  await waitFor(() =>
    expect(screen.getByRole("list", { name: "Points残高" }).textContent).toContain("52"),
  );
  expect(balances).toHaveLength(1);
}, 12_000);

it.each([
  { way: "確認のまま", isReopened: false },
  { way: "入力に戻って確認し直す", isReopened: true },
])("応答が失われた後に名義が固定されても、同じ購入として送り直す：$way", async ({ isReopened }) => {
  const { state, events, user, buy } = await openPurchase({}, [
    createConnection(),
    createConnection({ pointsConnectionId: "connection-2", pointsUserId: "points-user-2" }),
  ]);
  await waitFor(() => expect(events.connections).toHaveLength(1));
  const calls = mockApi("POST", "/auctions/auction-1/buy-now", () => {
    if (calls.length > 1) return dataResponse({ settlementId: "settlement-1" }, 202);
    // 購入は成立し、応答だけが失われた。
    state.auction = {
      ...state.auction,
      version: 7,
      remainingQuantity: 2,
      viewer: { ...state.auction.viewer!, pointsConnectionId: "connection-2" },
    };
    return HttpResponse.error();
  });
  mockApi("QUERY", "/settlements/settlement-1", () =>
    dataResponse({ settlementId: "settlement-1", status: "SETTLED" }),
  );
  await user.click(screen.getAllByRole("button", { name: /支払うPoints名義/ }).at(-1)!);
  await user.click(await screen.findByRole("option", { name: /points-user-2/ }));
  await buy("1");
  await user.click(await screen.findByRole("button", { name: "購入を確定する" }));
  await screen.findByRole("alert");
  events.send(7, { eventType: "QUANTITY_CHANGED", remainingQuantity: 2, buyNowPending: false });
  await screen.findByText("2 / 3個");

  if (isReopened) {
    await user.click(screen.getByRole("button", { name: "入力に戻る" }));
    await user.click(screen.getByRole("button", { name: "即決価格で購入" }));
  }
  await user.click(await screen.findByRole("button", { name: "購入を確定する" }));
  await screen.findByText("購入が成立しました。");
  expect(calls.map(({ body }) => body)).toEqual(
    Array(2).fill({ quantity: 1, pointsConnectionId: "connection-2" }),
  );
  const keys = calls.map(({ request }) => request.headers.get("Idempotency-Key"));
  expect(keys[1]).toBe(keys[0]);
});

it("購入が不成立になり名義の固定が外れたら、別の名義を選べる", async () => {
  const { state, events, user, buy } = await openPurchase({}, [
    createConnection(),
    createConnection({ pointsConnectionId: "connection-2", pointsUserId: "points-user-2" }),
  ]);
  await waitFor(() => expect(events.connections).toHaveLength(1));
  const findPayers = () => screen.queryAllByRole("button", { name: /支払うPoints名義/ });
  let status = "DEBITING";
  mockApi("QUERY", "/settlements/settlement-1", () =>
    dataResponse({ settlementId: "settlement-1", auctionId: "auction-1", status }),
  );
  const viewer = state.auction.viewer!;
  mockApi("POST", "/auctions/auction-1/buy-now", () => {
    state.auction = {
      ...state.auction,
      version: 6,
      buyNowPending: true,
      remainingQuantity: 2,
      viewer: { ...viewer, pointsConnectionId: "connection-1" },
    };
    return dataResponse({ settlementId: "settlement-1" }, 202);
  });
  await user.click(findPayers().at(-1)!);
  await user.click(await screen.findByRole("option", { name: /points-user-1/ }));
  await buy("1");
  await user.click(await screen.findByRole("button", { name: "購入を確定する" }));
  await waitFor(() => expect(findPayers()).toHaveLength(0));

  status = "FAILED_RESTORED";
  state.auction = {
    ...state.auction,
    version: 7,
    buyNowPending: false,
    remainingQuantity: 3,
    viewer,
  };
  events.send(7, { eventType: "QUANTITY_CHANGED", remainingQuantity: 3, buyNowPending: false });
  // 入札と購入の、それぞれの欄で選べる。
  await waitFor(() => expect(findPayers()).toHaveLength(2), { timeout: 7_000 });
}, 12_000);

it("入札中の人には、入札と自動入札が残ることを示す", async () => {
  const { buy } = await openPurchase({
    bidders: [{ ...VIEWER, priceTickCount: "2", quantity: 1 }],
    viewer: { autoBidMaxTickCount: null, pointsConnectionId: "connection-1", isWatched: false },
  });
  await buy("1");
  expect(await screen.findByText("購入しても、今の入札と自動入札は残ります。")).toBeTruthy();
});

it("残り数量を超える数量は送らず、先に売れていたら理由を示す", async () => {
  const { user, buy } = await openPurchase({ remainingQuantity: 2 });
  mockApi("POST", "/auctions/auction-1/buy-now", () =>
    problemResponse(409, "BUY_NOW_QUANTITY_UNAVAILABLE"),
  );
  await buy("3");
  expect(await screen.findByText("値が、決められた範囲にありません。")).toBeTruthy();
  await buy("1");
  await user.click(await screen.findByRole("button", { name: "購入を確定する" }));
  expect((await screen.findByRole("alert")).textContent).toContain("希望した数量が残っていません");
});

it.each([
  { reason: "即決価格がない", auction: { buyNowPrice: null } },
  { reason: "残り数量がない", auction: { remainingQuantity: 0, currentPrice: "40" } },
])("購入の欄を表示しないオークション：$reason", async ({ auction }) => {
  await openPurchase(auction);
  expect(screen.queryByRole("button", { name: "即決価格で購入" })).toBeNull();
});
