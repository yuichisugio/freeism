import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse } from "msw/http";
import { describe, expect, it } from "vite-plus/test";

import { dataResponse, mockApi, problemResponse } from "../../test/support/mock-api.ts";
import {
  createAuction,
  createBid,
  createConnection,
  mockAuction,
  VIEWER,
} from "../../test/support/mock-auction.ts";
import { mockAuth } from "../../test/support/mock-auth.ts";
import { renderApp } from "../../test/support/render-app.tsx";

const PRICE = "入札額（1個）";
const QUANTITY = "数量";
const LIMIT = "自動入札の上限（任意）";

/** 自分が50で2個入札し、上限80を設定していて、現在価格が30のオークション。 */
const JOINED_AUCTION = createAuction({
  currentPrice: "30",
  bidders: [
    { ...VIEWER, priceTickCount: "5", quantity: 2 },
    { userId: "user-b", name: "若葉", priceTickCount: "3", quantity: 2 },
  ],
  viewer: { autoBidMaxTickCount: "8", pointsConnectionId: "connection-1", isWatched: false },
});

async function openForm(options?: Parameters<typeof mockAuction>[0]) {
  mockAuth({ accounts: [VIEWER] });
  const auction = mockAuction(options);
  const { user } = await renderApp("/auctions/auction-1");
  await screen.findByRole("button", { name: "確認する" });
  const enter = async (label: string, value: string) => {
    const input = screen.getByLabelText(label);
    await user.clear(input);
    if (value) await user.type(input, value);
  };
  const review = () => user.click(screen.getByRole("button", { name: "確認する" }));
  return { ...auction, user, enter, review };
}

const valueOf = (label: string) => screen.getByLabelText<HTMLInputElement>(label).value;

/** 評価軸ごとの、必要額・残高・不足。 */
function readRequirements(): string[] {
  return within(screen.getByRole("list", { name: "Points残高" }))
    .getAllByRole("listitem")
    .map((item) =>
      [...item.querySelectorAll("dd")].map(({ textContent }) => textContent).join("|"),
    );
}

const readSummary = (term: string) =>
  within(screen.getByRole("region", { name: "入札の確認" })).getByText(term, { selector: "dt" })
    .nextElementSibling!.textContent;

describe("入札", () => {
  it("最大の必要額と注意を確かめてから、単位の個数で送る", async () => {
    const { user, enter, review } = await openForm();
    const calls = mockApi("POST", "/auctions/auction-1/bids", () =>
      dataResponse({ version: 6, acceptedPriceTickCount: "3", quantity: 2 }),
    );

    expect(valueOf(PRICE)).toBe("0");
    await user.click(screen.getByRole("button", { name: `${PRICE}を増やす` }));
    await enter(QUANTITY, "2");
    await enter(LIMIT, "100");
    await review();

    const heading = await screen.findByRole("heading", { name: "入札の確認" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(readSummary("1個当たりの入札額")).toBe("10");
    expect(readSummary("数量")).toBe("2個");
    expect(readSummary("自動入札の上限")).toBe("100");
    expect(readSummary("支払うPoints名義")).toContain("points-user-1");
    // 上限100の2個分を、3対2に分ける。
    await waitFor(() => expect(readRequirements()).toEqual(["120|100|20", "80|0|80"]));
    const confirmation = screen.getByRole("region", { name: "入札の確認" }).textContent;
    expect(confirmation).toContain("ほかの入札で支払う分が反映されていません");
    expect(confirmation).toContain("後から価格も数量も下げられません");
    expect(confirmation).toContain("ブラックカウントが公開プロフィールに表示されます");
    expect(calls).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "入札を確定する" }));
    const notice = (await screen.findByText("入札しました。")).closest("[role=status]")!;
    expect(notice.textContent).toContain("1個当たり30、2個");
    await waitFor(() => expect(document.activeElement).toBe(notice));
    expect(calls[0]!.body).toEqual({
      pointsConnectionId: "connection-1",
      quantity: 2,
      priceTickCount: "1",
      autoBidMaxTickCount: "10",
    });
    expect(calls[0]!.request.headers.get("Idempotency-Key")).toBeTruthy();
  });

  it("使える連携が複数あれば、支払う名義を選ぶまで進めない", async () => {
    const { user, review } = await openForm({
      connections: [
        createConnection(),
        createConnection({ pointsConnectionId: "connection-2", pointsUserId: "points-user-2" }),
        createConnection({ pointsConnectionId: "connection-3", providerId: "points-other" }),
      ],
    });
    const calls = mockApi("POST", "/auctions/auction-1/bids", () =>
      dataResponse({ version: 6, acceptedPriceTickCount: "0", quantity: 1 }),
    );
    await review();
    expect(await screen.findByText("入力してください。")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /支払うPoints名義/ }));
    expect(await screen.findAllByRole("option")).toHaveLength(2);
    await user.click(screen.getByRole("option", { name: /points-user-2/ }));
    await review();
    await user.click(await screen.findByRole("button", { name: "入札を確定する" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.body).toEqual({
      pointsConnectionId: "connection-2",
      quantity: 1,
      priceTickCount: "0",
    });
  });

  it.each([
    {
      field: "単位の倍数でない額",
      input: { [PRICE]: "55" },
      message: "入札の単位の倍数にしてください。",
    },
    { field: "最低の額に届かない額", input: { [PRICE]: "40" } },
    { field: "入札額より低い上限", input: { [PRICE]: "90", [LIMIT]: "80" } },
    { field: "今より少ない数量", input: { [QUANTITY]: "1" } },
    { field: "販売数量を超える数量", input: { [QUANTITY]: "4" } },
    {
      field: "額も上限もない入力",
      input: { [PRICE]: "", [LIMIT]: "" },
      message: "入力してください。",
    },
    {
      field: "数量を掛けると桁数を超える上限",
      input: { [LIMIT]: "900000000000000000000000000000" },
    },
  ])(
    "確認へ進まない入力：$field",
    async ({ input, message = "値が、決められた範囲にありません。" }) => {
      const { enter, review } = await openForm({ auction: JOINED_AUCTION });
      for (const [label, value] of Object.entries(input)) await enter(label, value);
      await review();
      expect(await screen.findByText(message)).toBeTruthy();
      expect(screen.queryByRole("heading", { name: "入札の確認" })).toBeNull();
    },
  );

  it("現在価格で枠が埋まっていれば、1単位高い額から入札できる", async () => {
    await openForm({
      auction: createAuction({
        currentPrice: "30",
        bidders: [{ userId: "user-b", name: "若葉", priceTickCount: "3", quantity: 3 }],
      }),
    });
    expect(valueOf(PRICE)).toBe("40");
    expect(screen.getByText(/10単位・40以上/)).toBeTruthy();
    expect(screen.getByRole("button", { name: `${PRICE}を減らす` }).matches(":disabled")).toBe(
      true,
    );
  });

  it("失敗しても確認を保ち、同じキーで送り直せる", async () => {
    const { user, review } = await openForm();
    let attempt = 0;
    const calls = mockApi("POST", "/auctions/auction-1/bids", () => {
      attempt += 1;
      if (attempt === 1) return HttpResponse.error();
      if (attempt === 2) {
        return problemResponse(429, "RATE_LIMITED", { headers: { "Retry-After": "30" } });
      }
      return dataResponse({ version: 6, acceptedPriceTickCount: "0", quantity: 1 });
    });
    await review();
    const confirm = await screen.findByRole("button", { name: "入札を確定する" });
    await user.click(confirm);
    expect(await screen.findByRole("alert")).toBeTruthy();
    await user.click(confirm);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("30"));
    await user.click(confirm);
    await screen.findByText("入札しました。");
    const keys = calls.map(({ request }) => request.headers.get("Idempotency-Key"));
    expect(new Set(keys).size).toBe(1);
  });

  it.each([
    { way: "確認のまま", isReopened: false },
    { way: "入力に戻って確認し直す", isReopened: true },
  ])(
    "応答が失われた後に名義と上限が決まっても、同じ入札として送り直す：$way",
    async ({ isReopened }) => {
      const { state, events, user, enter, review } = await openForm();
      await waitFor(() => expect(events.connections).toHaveLength(1));
      const ownBid = { priceTickCount: "0", quantity: 1 };
      const calls = mockApi("POST", "/auctions/auction-1/bids", () => {
        if (calls.length > 1) {
          return dataResponse({ version: 7, acceptedPriceTickCount: "0", quantity: 1 });
        }
        // 入札は受け付けられ、応答だけが失われた。
        state.auction = {
          ...state.auction,
          version: 7,
          bidders: [{ ...VIEWER, ...ownBid }],
          viewer: {
            autoBidMaxTickCount: "8",
            pointsConnectionId: "connection-1",
            isWatched: false,
          },
        };
        return HttpResponse.error();
      });
      await enter(LIMIT, "80");
      await review();
      await user.click(await screen.findByRole("button", { name: "入札を確定する" }));
      await screen.findByRole("alert");
      events.send(7, {
        eventType: "BID",
        ...createBid({ ...VIEWER, ...ownBid }),
        bidAt: undefined,
      });
      await screen.findByRole("table", { name: "暫定の順位" });

      if (isReopened) {
        await user.click(screen.getByRole("button", { name: "入力に戻る" }));
        await review();
      }
      await user.click(await screen.findByRole("button", { name: "入札を確定する" }));
      await screen.findByText("入札しました。");
      expect(calls.map(({ body }) => body)).toEqual(
        Array(2).fill({ ...ownBid, autoBidMaxTickCount: "8", pointsConnectionId: "connection-1" }),
      );
      const keys = calls.map(({ request }) => request.headers.get("Idempotency-Key"));
      expect(keys[1]).toBe(keys[0]);
    },
  );

  it("別の名義を選んだ後に名義が固定されたら、固定された名義で送る", async () => {
    const { state, events, user, review } = await openForm({
      connections: [
        createConnection(),
        createConnection({ pointsConnectionId: "connection-2", pointsUserId: "points-user-2" }),
      ],
    });
    await waitFor(() => expect(events.connections).toHaveLength(1));
    const calls = mockApi("POST", "/auctions/auction-1/bids", () =>
      dataResponse({ version: 7, acceptedPriceTickCount: "0", quantity: 1 }),
    );
    await user.click(screen.getByRole("button", { name: /支払うPoints名義/ }));
    await user.click(await screen.findByRole("option", { name: /points-user-1/ }));
    state.auction = {
      ...state.auction,
      version: 7,
      viewer: { ...state.auction.viewer!, pointsConnectionId: "connection-2" },
    };
    events.send(7, { eventType: "STATUS_CHANGED", status: "OPEN" });
    await screen.findByText(/points-user-2/);
    await review();
    await user.click(await screen.findByRole("button", { name: "入札を確定する" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.body).toMatchObject({ pointsConnectionId: "connection-2" });
  });

  it("ほかの人が先に入札していたら、最新の最低額を案内して入力を保つ", async () => {
    const { state, user, enter, review } = await openForm();
    mockApi("POST", "/auctions/auction-1/bids", () => {
      state.auction = {
        ...state.auction,
        version: 6,
        currentPrice: "50",
        bidders: [{ userId: "user-b", name: "若葉", priceTickCount: "5", quantity: 3 }],
      };
      return problemResponse(409, "BID_TOO_LOW");
    });
    await enter(PRICE, "20");
    await review();
    await user.click(await screen.findByRole("button", { name: "入札を確定する" }));
    expect((await screen.findByRole("alert")).textContent).toContain("最低の額を下回っています");
    await user.click(screen.getByRole("button", { name: "入力に戻る" }));
    expect(await screen.findByText(/10単位・60以上/)).toBeTruthy();
    expect(valueOf(PRICE)).toBe("20");
  });
});

describe("自動入札", () => {
  it("上限だけを変え、固定済みの名義で送り、新しい上限を表示する", async () => {
    const { state, user, enter, review } = await openForm({ auction: JOINED_AUCTION });
    // `version`は、上限だけの変更では進まない。
    const calls = mockApi("POST", "/auctions/auction-1/bids", () => {
      state.auction = {
        ...state.auction,
        viewer: { ...state.auction.viewer!, autoBidMaxTickCount: "12" },
      };
      return dataResponse({ version: 5, acceptedPriceTickCount: "5", quantity: 2 });
    });
    const readLimit = () =>
      screen.getByText("自動入札の上限", { selector: "dt" }).nextElementSibling!.textContent;
    expect(readLimit()).toContain("80");
    expect(valueOf(PRICE)).toBe("");
    expect(valueOf(QUANTITY)).toBe("2");
    expect(valueOf(LIMIT)).toBe("80");
    await enter(LIMIT, "120");
    await review();
    await screen.findByRole("heading", { name: "入札の確認" });
    expect(readSummary("1個当たりの入札額")).toBe("自動");
    await user.click(screen.getByRole("button", { name: "入札を確定する" }));
    await screen.findByText("入札しました。");
    expect(calls[0]!.body).toEqual({
      quantity: 2,
      autoBidMaxTickCount: "12",
      pointsConnectionId: "connection-1",
    });
    await waitFor(() => expect(readLimit()).toContain("120"));
    expect(valueOf(LIMIT)).toBe("120");
  });

  it("入札額だけを送るときも、設定済みの上限で最大の必要額を求める", async () => {
    const { enter, review } = await openForm({ auction: JOINED_AUCTION });
    await enter(PRICE, "60");
    await enter(LIMIT, "");
    await review();
    await screen.findByRole("heading", { name: "入札の確認" });
    expect(readSummary("自動入札の上限")).toBe("変更しない");
    await waitFor(() => expect(readRequirements()).toEqual(["96|100|0", "64|0|64"]));
  });

  it("上限を下げるときは、新しい上限で最大の必要額と桁数を確かめる", async () => {
    // 今の上限は、2個なら桁数に収まり、3個では収まらない。
    const { enter, review } = await openForm({
      auction: {
        ...JOINED_AUCTION,
        viewer: { ...JOINED_AUCTION.viewer!, autoBidMaxTickCount: `4${"0".repeat(28)}` },
      },
    });
    await enter(LIMIT, "60");
    await enter(QUANTITY, "3");
    await review();
    await screen.findByRole("heading", { name: "入札の確認" });
    await waitFor(() => expect(readRequirements()).toEqual(["108|100|8", "72|0|72"]));
  });

  it("受け付けられる額を下回った上限は、初期値にしない", async () => {
    await openForm({
      auction: createAuction({
        ...JOINED_AUCTION,
        currentPrice: "90",
        bidders: [
          { userId: "user-b", name: "若葉", priceTickCount: "9", quantity: 3 },
          { ...VIEWER, priceTickCount: "5", quantity: 2 },
        ],
      }),
    });
    expect(valueOf(LIMIT)).toBe("");
    expect(valueOf(PRICE)).toBe("100");
  });

  it("最低の額より上限を下げようとしたら、取消を案内する", async () => {
    const { enter, review } = await openForm({ auction: JOINED_AUCTION });
    await enter(LIMIT, "30");
    await review();
    expect(await screen.findByText(/自動入札を取り消してください/)).toBeTruthy();
  });

  it("設定済みの上限より高い額を入札しようとしたら、上限が入札額より低いことを示す", async () => {
    const { enter, review } = await openForm({ auction: JOINED_AUCTION });
    await enter(PRICE, "900");
    await review();
    expect(await screen.findByText(/上限は、入札額や/)).toBeTruthy();
  });

  it("Pointsの再認可が必要でも、自分の入札と上限を示し、上限を取り消せる", async () => {
    mockAuth({ accounts: [VIEWER] });
    const { state } = mockAuction({
      auction: JOINED_AUCTION,
      connections: [createConnection({ isActive: false })],
    });
    mockApi("DELETE", "/auctions/auction-1/auto-bid", () => {
      state.auction = {
        ...state.auction,
        viewer: { ...state.auction.viewer!, autoBidMaxTickCount: null },
      };
      return new HttpResponse(null, { status: 204 });
    });
    const { user } = await renderApp("/auctions/auction-1");
    await screen.findByRole("link", { name: "再認可する" });
    const readStanding = (term: string) =>
      screen.getByText(term, { selector: "dt" }).nextElementSibling!.textContent;
    expect(readStanding("自分の入札")).toBe("50 × 2個");
    expect(readStanding("割当")).toBe("2個");
    expect(readStanding("自動入札の上限")).toContain("80");
    await user.click(screen.getByRole("button", { name: "取り消す" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "取り消す" }));
    expect(await screen.findByText("自動入札を取り消しました。")).toBeTruthy();
    await waitFor(() => expect(readStanding("自動入札の上限")).toBe("なし"));
  });

  it("受け付け済みの入札が残ることを確かめてから、取り消す", async () => {
    const { state, user } = await openForm({ auction: JOINED_AUCTION });
    const calls = mockApi("DELETE", "/auctions/auction-1/auto-bid", () => {
      state.auction = {
        ...state.auction,
        viewer: { ...state.auction.viewer!, autoBidMaxTickCount: null },
      };
      return new HttpResponse(null, { status: 204 });
    });
    await user.click(screen.getByRole("button", { name: "取り消す" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText("受け付け済みの入札は残ります。")).toBeTruthy();
    await user.click(dialog.getByRole("button", { name: "取り消す" }));
    expect(await screen.findByText("自動入札を取り消しました。")).toBeTruthy();
    expect(calls).toHaveLength(1);
    await waitFor(() => expect(valueOf(LIMIT)).toBe(""));
    expect(valueOf(PRICE)).toBe("50");
  });
});
