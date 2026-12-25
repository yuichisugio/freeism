import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import type { NotificationDetail } from "../../../shared/contracts/notifications.ts";
import { setLanguage } from "../../i18n/language.ts";
import {
  dataResponse,
  mockApi,
  pageResponse,
  problemResponse,
} from "../../test/support/mock-api.ts";
import { mockAuth } from "../../test/support/mock-auth.ts";
import { renderApp } from "../../test/support/render-app.tsx";

const BASE: NotificationDetail = {
  notificationId: "n-1",
  notificationType: "ANNOUNCEMENT",
  title: null,
  target: null,
  detail: null,
  content: null,
  readAt: null,
  createdAt: "2026-12-23T08:20:00.000Z",
};

/** 通知の1件を持つAPI。戻り値は、既読の変更の要求。 */
function mockNotification(notification: Partial<NotificationDetail>) {
  let current: NotificationDetail = { ...BASE, ...notification };
  mockAuth({ accounts: [{ userId: "user-a", name: "青葉" }] });
  const countUnread = () => (current.readAt === null ? 1 : 0);
  mockApi("QUERY", "/me/notifications", () =>
    pageResponse([current], { unreadCount: countUnread() }),
  );
  mockApi("QUERY", "/me/notifications/:id", () => dataResponse(current));
  return mockApi("PATCH", "/me/notifications/:id", ({ body }) => {
    const { read } = body as { read: boolean };
    current = { ...current, readAt: read ? "2026-12-24T00:00:00.000Z" : null };
    return dataResponse({ ...current, unreadCount: countUnread() });
  });
}

describe("通知の詳細", () => {
  it("開いたときに既読にし、未読に戻した後は、同じ表示の間は既読にし直さない", async () => {
    const updates = mockNotification({ title: { ja: "お知らせ1" } });
    const { user } = await renderApp("/notifications/n-1");
    const header = within(screen.getByRole("banner"));
    await screen.findByRole("heading", { name: "お知らせ1" });
    await waitFor(() => expect(updates.map(({ body }) => body)).toEqual([{ read: true }]));
    expect(await header.findByRole("link", { name: "通知" })).toBeTruthy();

    await user.click(await screen.findByRole("button", { name: "未読に戻す" }));
    expect(await header.findByRole("link", { name: "通知（未読1件）" })).toBeTruthy();
    expect(screen.getByText("未読")).toBeTruthy();
    expect(updates.map(({ body }) => body)).toEqual([{ read: true }, { read: false }]);
  });

  it("一覧で未読に戻した通知を開き直すと、もう一度既読にする", async () => {
    const updates = mockNotification({ title: { ja: "お知らせ1" } });
    const { user } = await renderApp("/notifications/n-1");
    await screen.findByRole("button", { name: "未読に戻す" });
    const main = within(screen.getByRole("main"));
    // 既読にした後の取り直しが終わってから、一覧へ戻る。
    const header = within(screen.getByRole("banner"));
    await header.findByRole("link", { name: "通知" });
    await user.click(main.getByRole("link", { name: "通知" }));
    await user.click(await screen.findByRole("button", { name: /未読に戻す/ }));
    await header.findByRole("link", { name: "通知（未読1件）" });

    await user.click(main.getByRole("link", { name: "お知らせ1" }));
    await waitFor(() =>
      expect(updates.map(({ body }) => body)).toEqual([
        { read: true },
        { read: false },
        { read: true },
      ]),
    );
  });

  it("お知らせの本文を、改行を保って表示し、HTTPSのURLだけをリンクにする", async () => {
    const body =
      "1行目\n詳しくはhttps://example.com/a?b=1、または（https://example.org/c）を見てください。\nhttp://example.com と javascript:alert(1) <b>太字</b>";
    mockNotification({ title: { ja: "件名" }, content: { ja: { title: "件名", body } } });
    await renderApp("/notifications/n-1");
    const main = within(screen.getByRole("main"));
    const link = await main.findByRole("link", { name: "https://example.com/a?b=1" });
    expect(link.getAttribute("href")).toBe("https://example.com/a?b=1");
    expect(main.getByRole("link", { name: "https://example.org/c" })).toBeTruthy();
    expect(main.getAllByRole("link", { name: /:/ })).toHaveLength(2);
    expect(link.parentElement!.textContent).toBe(body);
  });

  it("URLの末尾の括弧は、URLの中に対応する括弧があるときだけ、リンクに含める", async () => {
    const body =
      "https://example.com/Foo_(bar) と (https://example.com/a) と（https://example.com/b_(c)）と(https://example.com/d_(e))。";
    mockNotification({ title: { ja: "件名" }, content: { ja: { title: "件名", body } } });
    await renderApp("/notifications/n-1");
    const main = within(screen.getByRole("main"));
    const links = await main.findAllByRole("link", { name: /https:/ });
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "https://example.com/Foo_(bar)",
      "https://example.com/a",
      "https://example.com/b_(c)",
      "https://example.com/d_(e)",
    ]);
    expect(links[0]!.parentElement!.textContent).toBe(body);
  });

  it("本文を、選択中の言語、なければもう一方の言語で表示する", async () => {
    mockNotification({
      title: { ja: "日本語の件名", en: "English title" },
      content: {
        ja: { title: "日本語の件名", body: "日本語の本文" },
        en: { title: "English title", body: "English body" },
      },
    });
    await renderApp("/notifications/n-1");
    await screen.findByText("日本語の本文");
    setLanguage("en");
    expect(await screen.findByText("English body")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "English title" })).toBeTruthy();
  });

  it.each<{
    type: NotificationDetail["notificationType"];
    target: NotificationDetail["target"];
    detail: NotificationDetail["detail"];
    heading: string;
    texts: string[];
    link: [string, string];
  }>([
    {
      type: "BID_OUTBID",
      target: { auctionId: "a-1" },
      detail: { auctionTitle: "X", currentPrice: "1234.5" },
      heading: "「X」の暫定の落札者から外れました",
      texts: ["現在価格（1個当たり）", "1,234.5"],
      link: ["オークションを見る", "/auctions/a-1"],
    },
    {
      type: "AUCTION_WON",
      target: { settlementId: "s-1" },
      detail: { auctionTitle: "X", quantity: 2, unitPrice: "16.25" },
      heading: "「X」を落札しました",
      texts: ["落札数量", "2", "1個当たりの落札価格", "16.25"],
      link: ["落札証明を見る", "/settlements/s-1"],
    },
    {
      type: "BUY_NOW_SETTLED",
      target: { settlementId: "s-1" },
      detail: { auctionTitle: "X", quantity: 3, unitPrice: "20" },
      heading: "「X」の即時購入が確定しました",
      texts: ["購入数量", "3", "即決価格（1個当たり）", "20"],
      link: ["落札証明を見る", "/settlements/s-1"],
    },
    {
      type: "AUCTION_CANCELLED",
      target: { auctionId: "a-1" },
      detail: { auctionTitle: "X" },
      heading: "運営が「X」を取り消しました",
      texts: ["このオークションは精算しません。"],
      link: ["オークションを見る", "/auctions/a-1"],
    },
    {
      type: "SETTLEMENT_FAILED",
      target: { settlementId: "s-1" },
      detail: { auctionTitle: "X" },
      heading: "「X」を精算できませんでした",
      texts: ["精算の失敗"],
      link: ["精算を見る", "/settlements/s-1"],
    },
    {
      type: "SETTLEMENT_FAILED",
      target: { auctionId: "a-1" },
      detail: { auctionTitle: "X" },
      heading: "「X」を精算できませんでした",
      texts: ["精算の失敗"],
      link: ["オークションを見る", "/auctions/a-1"],
    },
    {
      type: "REVIEW_RECEIVED",
      target: { settlementId: "s-1", winnerUserId: "user-a" },
      detail: { auctionTitle: "X" },
      heading: "「X」の評価を受け取りました",
      texts: ["評価"],
      link: ["評価と落札証明を見る", "/settlements/s-1"],
    },
    {
      type: "POINTS_REAUTH_REQUIRED",
      target: { pointsConnectionId: "c-1" },
      detail: { providerDisplayName: "公式のPoints" },
      heading: "「公式のPoints」の再認可が必要です",
      texts: ["Points連携"],
      link: ["Points連携を開く", "/settings/points-connection"],
    },
  ])(
    "$type の内容と、関連する画面（$link.1）への導線を表示する",
    async ({ type, target, detail, heading, texts, link }) => {
      mockNotification({ notificationType: type, target, detail });
      await renderApp("/notifications/n-1");
      const main = within(screen.getByRole("main"));
      expect((await main.findByRole("heading")).textContent).toBe(heading);
      for (const text of texts) expect(main.getByText(text)).toBeTruthy();
      expect(main.getByRole("link", { name: link[0] }).getAttribute("href")).toBe(link[1]);
    },
  );

  it("確認してから削除し、一覧で完了の案内へフォーカスを移す", async () => {
    mockNotification({ title: { ja: "お知らせ1" } });
    const deletions = mockApi(
      "DELETE",
      "/me/notifications/:id",
      () => new Response(null, { status: 204 }),
    );
    const { user, router } = await renderApp("/notifications/n-1");
    await user.click(await screen.findByRole("button", { name: "削除" }));
    const dialog = within(await screen.findByRole("alertdialog", { name: "通知を削除しますか？" }));
    expect(deletions).toHaveLength(0);
    await user.click(dialog.getByRole("button", { name: "削除" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/notifications"));
    const notice = await screen.findByText("通知を削除しました。");
    await waitFor(() => expect(notice.closest('[role="status"]')).toBe(document.activeElement));
    expect(deletions.map(({ params }) => params.id)).toEqual(["n-1"]);
  });

  it("削除に失敗したら、確認の中で理由を示す", async () => {
    mockNotification({ title: { ja: "お知らせ1" } });
    mockApi("DELETE", "/me/notifications/:id", () => problemResponse(500, "INTERNAL_ERROR"));
    const { user } = await renderApp("/notifications/n-1");
    await user.click(await screen.findByRole("button", { name: "削除" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "削除" }));
    expect((await dialog.findByRole("alert")).textContent).toContain("処理に失敗しました");
  });

  it("本人が受け取っていない通知は、見つからないと案内する", async () => {
    mockNotification({});
    mockApi("QUERY", "/me/notifications/:id", () => problemResponse(404, "RESOURCE_NOT_FOUND"));
    await renderApp("/notifications/n-1");
    expect((await screen.findByRole("alert")).textContent).toContain("見つかりませんでした。");
  });
});
