import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import type { Notification } from "../../../shared/contracts/notifications.ts";
import { setLanguage } from "../../i18n/language.ts";
import {
  dataResponse,
  mockApi,
  pageResponse,
  problemResponse,
} from "../../test/support/mock-api.ts";
import { mockAuth } from "../../test/support/mock-auth.ts";
import { renderApp } from "../../test/support/render-app.tsx";

const OUTBID: Notification = {
  notificationId: "n-outbid",
  notificationType: "BID_OUTBID",
  title: null,
  target: { auctionId: "auction-a" },
  detail: { auctionTitle: "用語集づくりの手伝い" },
  readAt: null,
  createdAt: "2026-12-23T08:20:00.000Z",
};
const ANNOUNCEMENT: Notification = {
  notificationId: "n-announcement",
  notificationType: "ANNOUNCEMENT",
  title: { ja: "年末年始の運営について" },
  target: null,
  detail: null,
  readAt: "2026-12-23T03:00:00.000Z",
  createdAt: "2026-12-23T01:00:00.000Z",
};

/** 通知を持つAPI。既読の変更を保存し、既読状態だけで絞り込む。 */
function mockNotifications(items: Notification[], meta: Record<string, unknown> = {}) {
  let notifications = items;
  const setReadAt = (readAt: string | null, id?: string) => {
    notifications = notifications.map((item) =>
      id === undefined || item.notificationId === id ? { ...item, readAt } : item,
    );
  };
  const countUnread = () => notifications.filter(({ readAt }) => readAt === null).length;
  const lists = mockApi("QUERY", "/me/notifications", ({ body }) => {
    const { readFilter } = body as { readFilter?: "UNREAD" | "READ" };
    const shown = notifications.filter(
      ({ readAt }) => !readFilter || (readAt === null) === (readFilter === "UNREAD"),
    );
    return pageResponse(shown, { unreadCount: countUnread(), ...meta });
  });
  mockApi("PATCH", "/me/notifications/:id", ({ params, body }) => {
    const { read } = body as { read: boolean };
    const readAt = read ? "2026-12-24T00:00:00.000Z" : null;
    setReadAt(readAt, params.id);
    return dataResponse({ notificationId: params.id, readAt, unreadCount: countUnread() });
  });
  mockApi("POST", "/me/notifications/read-all", () => {
    setReadAt("2026-12-24T00:00:00.000Z");
    return dataResponse({ unreadCount: 0 });
  });
  return lists;
}

function login() {
  mockAuth({ accounts: [{ userId: "user-a", name: "青葉" }] });
}

describe("通知の一覧", () => {
  it("通知ごとに、タイトル・種類・日時・既読状態を表示し、開くだけでは既読にしない", async () => {
    login();
    const lists = mockNotifications([OUTBID, ANNOUNCEMENT]);
    await renderApp("/notifications");
    const main = within(screen.getByRole("main"));
    const [outbid, announcement] = await main.findAllByRole("listitem");

    const link = within(outbid!).getByRole("link");
    expect(link.textContent).toBe("「用語集づくりの手伝い」の暫定の落札者から外れました");
    expect(link.getAttribute("href")).toBe("/notifications/n-outbid");
    expect(outbid!.textContent).toContain("落札圏外");
    expect(outbid!.textContent).toContain("2026/12/23 17:20");
    expect(within(outbid!).getByText("未読")).toBeTruthy();
    expect(within(announcement!).getByText("既読")).toBeTruthy();
    expect(screen.getByRole("link", { name: "通知（未読1件）" })).toBeTruthy();
    // ヘッダーの未読件数と一覧は、1回の取得を共有する。
    expect(lists).toHaveLength(1);
  });

  it("お知らせのタイトルは、選択中の言語がなければ、もう一方の言語で表示する", async () => {
    login();
    mockNotifications([ANNOUNCEMENT]);
    await renderApp("/notifications");
    await screen.findByRole("link", { name: "年末年始の運営について" });

    setLanguage("en");
    expect(await screen.findByRole("heading", { name: "Notifications" })).toBeTruthy();
    const title = screen.getByText("年末年始の運営について");
    expect(title.closest("[lang]")?.getAttribute("lang")).toBe("ja");
  });

  it("既読状態・種類・検索語の条件をURLに書き、1ページ目から取得する", async () => {
    login();
    const lists = mockNotifications([ANNOUNCEMENT], { page: 2, hasPrevious: true });
    const { user, router } = await renderApp("/notifications?page=2");
    await screen.findByRole("link", { name: "年末年始の運営について" });

    await user.click(screen.getByRole("radio", { name: "未読" }));
    await user.click(screen.getByRole("button", { name: "種類" }));
    await user.click(screen.getByRole("checkbox", { name: "お知らせ" }));
    await user.click(screen.getByRole("checkbox", { name: "オークションの取消" }));
    await user.type(screen.getByRole("searchbox", { name: "検索語" }), " 年末 {Enter}");

    await waitFor(() =>
      expect(lists.at(-1)!.body).toEqual({
        readFilter: "UNREAD",
        notificationTypes: ["ANNOUNCEMENT", "AUCTION_CANCELLED"],
        q: "年末",
      }),
    );
    expect(router.state.location.search).toEqual({
      read: "UNREAD",
      types: ["ANNOUNCEMENT", "AUCTION_CANCELLED"],
      q: "年末",
    });
    expect(screen.getByRole("button", { name: "種類（2）" })).toBeTruthy();
  });

  it("URLの条件とページを復元し、ページを送る", async () => {
    login();
    const lists = mockNotifications([ANNOUNCEMENT], { page: 2, hasPrevious: true, hasNext: true });
    const { user } = await renderApp("/notifications?read=READ&types=ANNOUNCEMENT&q=2026&page=2");
    await screen.findByRole("link", { name: "年末年始の運営について" });
    const conditions = { readFilter: "READ", notificationTypes: ["ANNOUNCEMENT"], q: "2026" };
    expect(lists.map(({ body }) => body)).toContainEqual({ ...conditions, page: 2 });
    expect(screen.getByRole<HTMLInputElement>("searchbox", { name: "検索語" }).value).toBe("2026");

    await user.click(screen.getByRole("button", { name: "次のページ" }));
    await waitFor(() => expect(lists.at(-1)!.body).toEqual({ ...conditions, page: 3 }));
  });

  it("1ページ目に戻ったら、ページをURLに書かない", async () => {
    login();
    mockNotifications([ANNOUNCEMENT], { page: 2, hasPrevious: true });
    const { user, router } = await renderApp("/notifications?page=2");
    await user.click(await screen.findByRole("button", { name: "前のページ" }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
  });

  it("絞り込みで通知が一覧から消えたら、一覧へフォーカスを移す", async () => {
    login();
    mockNotifications([ANNOUNCEMENT], {});
    const { user } = await renderApp("/notifications?read=READ");
    await user.click(await screen.findByRole("button", { name: /未読に戻す/ }));
    expect(await screen.findByText("通知はありません。")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "通知" }));

    await user.click(screen.getByRole("radio", { name: "未読" }));
    await screen.findByRole("link", { name: "年末年始の運営について" });
    await user.click(screen.getByRole("button", { name: "すべて既読" }));
    expect(await screen.findByText("通知はありません。")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "通知" }));
  });

  it("削除の案内は、URLから消し、条件を変えても残す", async () => {
    login();
    mockNotifications([ANNOUNCEMENT]);
    const { user, router } = await renderApp("/notifications?deleted=1");
    const notice = await screen.findByText("通知を削除しました。");
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    await waitFor(() => expect(notice.closest('[role="status"]')).toBe(document.activeElement));
    await user.click(screen.getByRole("radio", { name: "既読" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ read: "READ" }));
    expect(screen.getByText("通知を削除しました。")).toBeTruthy();
  });

  it("既読の通知を未読に戻し、その通知へフォーカスを移す", async () => {
    login();
    mockNotifications([ANNOUNCEMENT]);
    const { user } = await renderApp("/notifications");
    await user.click(
      await screen.findByRole("button", { name: "未読に戻す 年末年始の運営について" }),
    );
    expect(await screen.findByRole("link", { name: "通知（未読1件）" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /未読に戻す/ })).toBeNull();
    expect(document.activeElement?.textContent).toBe("年末年始の運営について");
  });

  it("すべて既読にし、未読がなければ操作できない", async () => {
    login();
    mockNotifications([OUTBID]);
    const { user } = await renderApp("/notifications");
    await screen.findByRole("link", { name: "通知（未読1件）" });
    const readAll = screen.getByRole<HTMLButtonElement>("button", { name: "すべて既読" });
    await user.click(readAll);
    expect(await screen.findByRole("link", { name: "通知" })).toBeTruthy();
    expect(await screen.findByRole("button", { name: /未読に戻す/ })).toBeTruthy();
    expect(readAll.disabled).toBe(true);
  });

  it("0件と、既読の変更の失敗を案内する", async () => {
    login();
    mockNotifications([]);
    const { user } = await renderApp("/notifications");
    expect(await screen.findByText("通知はありません。")).toBeTruthy();

    mockNotifications([ANNOUNCEMENT]);
    mockApi("PATCH", "/me/notifications/:id", () =>
      problemResponse(429, "RATE_LIMITED", { headers: { "Retry-After": "30" } }),
    );
    await user.click(screen.getByRole("radio", { name: "既読" }));
    await user.click(await screen.findByRole("button", { name: /未読に戻す/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("操作の回数が多すぎます。");
  });
});
