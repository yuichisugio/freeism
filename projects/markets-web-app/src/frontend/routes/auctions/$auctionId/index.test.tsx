import { act, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse } from "msw/http";
import { describe, expect, it } from "vite-plus/test";

import { readReturnPath } from "../../../auth/return-path.ts";
import { setLanguage } from "../../../i18n/language.ts";
import {
  dataResponse,
  mockApi,
  pageResponse,
  problemResponse,
} from "../../../test/support/mock-api.ts";
import {
  createAuction,
  createBid,
  createConnection,
  HOUR,
  isoAfter,
  mockAuction,
  VIEWER,
} from "../../../test/support/mock-auction.ts";
import { mockAuth } from "../../../test/support/mock-auth.ts";
import { renderApp } from "../../../test/support/render-app.tsx";

const RANKED_BIDDERS = [
  { userId: "user-b", name: "若葉", priceTickCount: "9", quantity: 1 },
  { userId: "user-c", name: "紅葉", priceTickCount: "7", quantity: 3 },
  { userId: "user-d", name: "落葉", priceTickCount: "5", quantity: 2 },
];

async function openAuction() {
  const app = await renderApp("/auctions/auction-1");
  await screen.findByRole("heading", { level: 1, name: "設計レビュー 60分" });
  return app;
}

/** 項目の名前から、値の文を読む。 */
function readDetail(term: string): string {
  return screen.getByText(term, { selector: "dt" }).nextElementSibling!.textContent;
}

function readRows(table: string): string[] {
  return within(screen.getByRole("table", { name: table }))
    .getAllByRole("row")
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole("cell")
        .map((cell) => cell.textContent.trim())
        .join("|"),
    );
}

const panel = () => within(screen.getByRole("region", { name: "入札と購入" }));

describe("オークションの詳細", () => {
  it("設定と現在の状態を、すべて表示する", async () => {
    mockAuth();
    mockAuction({
      auction: createAuction({
        startsAt: "2026-07-01T03:00:00.000Z",
        endsAt: "2099-07-02T15:30:00.000Z",
        extensionThresholdSeconds: 300,
        extensionDurationSeconds: 600,
        maxExtensions: 5,
        extensionCount: 2,
        packageNames: ["地域パッケージ"],
        currentPrice: "123456789012345678901234567890.5",
        buyNowPrice: "500",
        remainingQuantity: 2,
        viewer: null,
      }),
    });
    await openAuction();

    expect(screen.getByText("TypeScriptの設計を一緒に見直します。")).toBeTruthy();
    const externalLink = screen.getByRole("link", { name: "https://example.com/review" });
    expect(externalLink.getAttribute("target")).toBe("_blank");
    expect(externalLink.getAttribute("rel")).toContain("noreferrer");
    expect(screen.getByRole("link", { name: "出品する人" }).getAttribute("href")).toBe(
      "/users/user-seller",
    );
    expect(readDetail("現在価格（1個）")).toBe("123,456,789,012,345,678,901,234,567,890.5");
    expect(readDetail("残り時間")).toContain("終了 2099/07/03 00:30 (2099/07/02 15:30 UTC)");
    expect(readDetail("残り数量")).toBe("2 / 3個");
    expect(readDetail("即決価格（1個）")).toBe("500");
    expect(readDetail("開始")).toBe("2026/07/01 12:00 (03:00 UTC)");
    expect(readDetail("タイムゾーン")).toBe("Asia/Tokyo");
    expect(readDetail("終了延長")).toContain("残り300秒以内の入札で600秒延長（5回まで）");
    expect(readDetail("終了延長")).toContain("延長した回数：2回");
    expect(readDetail("販売数量")).toBe("3個");
    expect(readDetail("入札の単位")).toBe("10");
    expect(readDetail("パッケージ")).toBe("地域パッケージ");
    expect(readDetail("購入方式")).toContain("消費");
    expect(readDetail("Pointsの接続先")).toBe("Freeism Points");
    expect(readDetail("オークションID")).toContain("auction-1");
    expect(readRows("支払うポイントの割合")).toEqual([
      expect.stringMatching(/環境保全.*criterion-env\|3\|1$/),
      expect.stringMatching(/criterion-hidden\|2\|0\.5$/),
    ]);
    expect(screen.getByRole("heading", { name: "落札価格の決まり方" })).toBeTruthy();
  });

  it("順位ごとの割当と、最後の人への注意を表示する", async () => {
    mockAuth({ accounts: [{ userId: "user-c", name: "紅葉" }] });
    mockAuction({ auction: createAuction({ bidders: RANKED_BIDDERS, currentPrice: "70" }) });
    await openAuction();

    await waitFor(() =>
      expect(readRows("暫定の順位")).toEqual([
        expect.stringMatching(/若葉\|90\|1\|1$/),
        expect.stringMatching(/紅葉.*自分\|70\|3\|2$/),
        expect.stringMatching(/落葉\|50\|2\|0$/),
      ]),
    );
    expect(screen.getByRole("main").textContent).toContain(
      "割当がある最後の人（紅葉）は、希望した数量が残っていないことがあります。",
    );
  });

  it("入札履歴を20件ずつ表示し、ページをURLに残す", async () => {
    mockAuth();
    mockAuction();
    const calls = mockApi("QUERY", "/auctions/auction-1/bids", ({ body }) =>
      (body as { page?: number }).page === 2
        ? pageResponse([createBid({ name: "二枚目" })], { page: 2, hasPrevious: true })
        : pageResponse([createBid({ bidType: "AUTO", quantity: 2 })], { hasNext: true }),
    );
    const { user, router } = await openAuction();

    await waitFor(() =>
      expect(readRows("入札履歴")).toEqual([
        expect.stringMatching(/^2026\/07\/01 12:00 \(03:00 UTC\)\|.*若葉\|50\|2\|自動$/),
      ]),
    );
    await user.click(screen.getByRole("button", { name: "次のページ" }));
    await waitFor(() => expect(readRows("入札履歴")[0]).toContain("二枚目"));
    expect(router.state.location.href).toBe("/auctions/auction-1?page=2");
    await user.click(screen.getByRole("button", { name: "前のページ" }));
    await waitFor(() => expect(router.state.location.href).toBe("/auctions/auction-1"));
    expect(calls.map(({ body }) => body)).toContainEqual({ page: 2 });
  });

  it("説明も入札もないことを示す", async () => {
    mockAuth();
    mockAuction({ auction: createAuction({ description: null, externalUrls: [] }) });
    await openAuction();
    expect(screen.getByText("説明はありません。")).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText("まだ入札はありません。")).toHaveLength(2));
    expect(readDetail("即決価格（1個）")).toBe("なし");
    expect(readDetail("終了延長")).toBe("なし");
  });

  it("存在しないオークションでは、見つからないことを示す", async () => {
    mockAuth();
    mockAuction();
    mockApi("QUERY", "/auctions/auction-1", () => problemResponse(404, "RESOURCE_NOT_FOUND"));
    await renderApp("/auctions/auction-1");
    expect(await screen.findByRole("heading", { level: 1, name: /見つかりません/ })).toBeTruthy();
  });

  it("現在価格と残り時間を、入札と購入の欄より先に読める", async () => {
    mockAuth({ accounts: [VIEWER] });
    mockAuction();
    await openAuction();
    const price = screen.getByText("現在価格（1個）", { selector: "dt" });
    const position = price.compareDocumentPosition(
      screen.getByRole("region", { name: "入札と購入" }),
    );
    expect(position).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("終了時刻を過ぎて即時購入の結果を待つ間は、その旨を残り時間に示す", async () => {
    mockAuth({ accounts: [VIEWER] });
    mockAuction({ auction: createAuction({ endsAt: isoAfter(-HOUR), buyNowPending: true }) });
    await openAuction();
    expect(readDetail("残り時間")).toContain("即時購入の結果を待っています");
  });

  it("売り切れて終了時刻の前に終わったら、元の終了時刻を予定として示す", async () => {
    mockAuth();
    mockAuction({
      auction: createAuction({
        status: "CLOSING",
        endsAt: "2099-07-02T15:30:00.000Z",
        remainingQuantity: 0,
      }),
    });
    await openAuction();
    expect(readDetail("状態")).toBe("終了終了予定 2099/07/03 00:30 (2099/07/02 15:30 UTC)");
  });
});

it("ウォッチリストに入れているかを示し、切り替えられる", async () => {
  mockAuth({ accounts: [VIEWER] });
  mockAuction();
  const calls = mockApi(
    "PUT",
    "/me/watchlist/auction-1",
    () => new HttpResponse(null, { status: 204 }),
  );
  const { user } = await openAuction();
  const star = await screen.findByRole("button", { name: /ウォッチリスト/, pressed: false });
  await user.click(star);
  await waitFor(() => expect(calls).toHaveLength(1));
});

it("編集を保存した直後に開いたら、保存したことを示す", async () => {
  mockAuth({ accounts: [VIEWER] });
  mockAuction();
  const { router } = await renderApp("/help");
  await act(() =>
    router.navigate({
      to: "/auctions/$auctionId",
      params: { auctionId: "auction-1" },
      state: { isAuctionUpdated: true },
    }),
  );
  const notice = (await screen.findByText("変更を保存しました。")).closest("[role=status]");
  expect(document.activeElement).toBe(notice);
});

describe("入札できない理由", () => {
  it("未ログインでは、ログインを案内し、リアルタイム配信へ接続しない", async () => {
    mockAuth();
    const { events } = mockAuction({ auction: createAuction({ viewer: null }) });
    const { user } = await openAuction();
    await user.click(await panel().findByRole("button", { name: "ログイン" }));
    expect(await screen.findByRole("dialog", { name: "ログイン" })).toBeTruthy();
    expect(events.connections).toHaveLength(0);
  });

  it.each([
    {
      reason: "出品者本人",
      auction: { seller: VIEWER },
      text: /自分の出品には入札できません。/,
    },
    {
      reason: "取消",
      auction: { status: "CANCELLED" },
      text: /この出品は取り消されました。/,
    },
    {
      reason: "終了",
      auction: { status: "CLOSING" },
      text: /このオークションは終了しました。/,
    },
    {
      reason: "開始前",
      auction: { status: "SCHEDULED", startsAt: "2099-07-01T03:00:00.000Z" },
      text: /2099\/07\/01 12:00 \(03:00 UTC\).*から入札できます。/,
    },
    {
      reason: "即時購入の結果待ち",
      auction: { buyNowPending: true, buyNowPrice: "100" },
      text: /即時購入の結果が出るまで、入札と購入はできません。/,
    },
  ] as const)("理由だけを示す状態：$reason", async ({ auction, text }) => {
    mockAuth({ accounts: [VIEWER] });
    mockAuction({ auction: createAuction(auction) });
    await openAuction();
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "入札と購入" }).textContent).toMatch(text),
    );
    expect(panel().queryByRole("button", { name: /確認する|購入/ })).toBeNull();
  });

  it("退会済みの本人では、連携を取得せずに理由を示す", async () => {
    mockAuth({ accounts: [{ ...VIEWER, profileStatus: "CLOSED" }] });
    mockAuction();
    const calls = mockApi("QUERY", "/me/points-connections", () =>
      problemResponse(403, "ACCOUNT_CLOSED"),
    );
    await openAuction();
    expect(await screen.findByText("退会済みのアカウントでは入札できません。")).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it.each([
    {
      state: "別の接続先だけ",
      connection: { providerId: "points-other" },
      name: "Pointsと連携する",
    },
    { state: "再認可が必要", connection: { isActive: false }, name: "再認可する" },
  ])("連携の画面へ案内して戻り先を残す連携：$state", async ({ connection, name }) => {
    mockAuth({ accounts: [VIEWER] });
    mockAuction({ connections: [createConnection(connection)] });
    mockApi("QUERY", "/points-providers", () => dataResponse([]));
    const { user, router } = await openAuction();
    await user.click(await screen.findByRole("link", { name }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/points-connection"));
    expect(readReturnPath()).toBe("/auctions/auction-1");
  });

  it("支払名義が固定済みなら、ほかの有効な連携があっても再認可を求める", async () => {
    mockAuth({ accounts: [VIEWER] });
    mockAuction({
      auction: createAuction({
        viewer: { autoBidMaxTickCount: null, pointsConnectionId: "connection-1", isWatched: false },
      }),
      connections: [
        createConnection({ isActive: false }),
        createConnection({ pointsConnectionId: "connection-2" }),
      ],
    });
    await openAuction();
    expect(await screen.findByRole("link", { name: "再認可する" })).toBeTruthy();
  });
});

describe("編集と取消", () => {
  const ADMIN = { userId: "user-admin", name: "運営", role: "appAdmin" as const };

  it.each([
    {
      state: "開始前の出品者",
      account: VIEWER,
      status: "SCHEDULED",
      actions: ["編集", "出品を取り消す"],
    },
    { state: "開催中の出品者", account: VIEWER, status: "OPEN", actions: [] },
    { state: "開始前の運営", account: ADMIN, status: "SCHEDULED", actions: ["運営として取り消す"] },
    { state: "開催中の運営", account: ADMIN, status: "OPEN", actions: ["運営として取り消す"] },
    { state: "終了後の運営", account: ADMIN, status: "CLOSING", actions: [] },
    { state: "取消後の運営", account: ADMIN, status: "CANCELLED", actions: [] },
  ] as const)("$state：$actions だけを表示する", async ({ account, status, actions }) => {
    mockAuth({ accounts: [account] });
    mockAuction({
      auction: createAuction({
        seller: VIEWER,
        status,
        startsAt: isoAfter(status === "SCHEDULED" ? HOUR : -HOUR),
      }),
    });
    await openAuction();
    await screen.findByRole("button", { name: /アカウントのメニュー/ });
    const names = ["編集", "出品を取り消す", "運営として取り消す"];
    expect(
      names.filter(
        (name) => screen.queryByRole("button", { name }) ?? screen.queryByRole("link", { name }),
      ),
    ).toEqual(actions);
  });

  it("開始時刻を過ぎた出品者には、状態が変わる前でも表示しない", async () => {
    mockAuth({ accounts: [VIEWER] });
    mockAuction({
      auction: createAuction({ seller: VIEWER, status: "SCHEDULED", startsAt: isoAfter(-1_000) }),
    });
    await openAuction();
    await screen.findByText("自分の出品には入札できません。");
    expect(screen.queryByRole("link", { name: "編集" })).toBeNull();
  });

  it("確認してから取り消し、取り消した状態を表示する", async () => {
    mockAuth({ accounts: [ADMIN] });
    const { state } = mockAuction();
    let isPending = true;
    const calls = mockApi("POST", "/auctions/auction-1/cancellations", () => {
      if (isPending) return problemResponse(409, "BUY_NOW_PENDING");
      state.auction = { ...state.auction, status: "CANCELLED", version: 6 };
      return dataResponse({ auctionId: "auction-1", status: "CANCELLED", version: 6 });
    });
    const { user } = await openAuction();

    await user.click(await screen.findByRole("button", { name: "運営として取り消す" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText("入札があっても、精算しません。")).toBeTruthy();
    expect(dialog.getByText("取り消した出品は、元に戻せません。")).toBeTruthy();
    await user.click(dialog.getByRole("button", { name: "出品を取り消す" }));
    expect((await dialog.findByRole("alert")).textContent).toContain(
      "即時購入の結果を待っています",
    );

    isPending = false;
    await user.click(dialog.getByRole("button", { name: "出品を取り消す" }));
    const notice = (await screen.findByText("出品を取り消しました。")).closest("[role=status]");
    await waitFor(() => expect(document.activeElement).toBe(notice));
    expect(await panel().findByText("この出品は取り消されました。")).toBeTruthy();
    expect(calls[1]!.body).toEqual({});
  });
});

it("表示言語を切り替えても、入力と確認を保つ", async () => {
  mockAuth({ accounts: [VIEWER] });
  mockAuction();
  const { user } = await openAuction();
  const quantity = await screen.findByLabelText("数量");
  await user.clear(quantity);
  await user.type(quantity, "2");
  await user.click(screen.getByRole("button", { name: "確認する" }));
  await screen.findByRole("heading", { name: "入札の確認" });
  act(() => setLanguage("en"));
  expect(await screen.findByRole("heading", { name: "Review your bid" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Back to input" }));
  expect(screen.getByLabelText<HTMLInputElement>("Quantity").value).toBe("2");
});
