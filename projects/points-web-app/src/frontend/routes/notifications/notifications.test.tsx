import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import type { MyNotification } from "../../../shared/contracts/notifications";
import { bodyOf, mockApi } from "../../test/support/api-responses";
import { mockSignedIn } from "../../test/support/msw-server";
import {
  announcementNotification,
  pointResultNotification,
} from "../../test/support/notification-factories";
import { renderRoute } from "../../test/support/render-route";

/**
 * 本人の通知の一覧の取得を、指定した通知と未読の総数の応答に置き換える。
 * 送った本文を順に記録した配列を返す。
 */
function mockNotifications(items: MyNotification[], unreadCount: number) {
  return mockApi("/me/notifications", () => HttpResponse.json(bodyOf(items, { unreadCount })));
}

/**
 * 通知の一覧の画面の、表示・絞り込み・既読の操作を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知の閲覧と保存
 * @see ./index.tsx
 */
describe("通知の一覧", () => {
  it("新しい順の通知を、タイトル・種類・送信元・日時・既読状態と未読の総数で表示する", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    const requests = mockNotifications([announcementNotification(), pointResultNotification()], 3);
    renderRoute("/notifications");

    const list = await screen.findByRole("list", { name: "通知の一覧" });
    const items = within(list).getAllByRole("listitem");
    expect(within(items[0]!).getByRole("link", { name: "メンテナンスのお知らせ" })).toBeTruthy();
    expect(
      within(items[0]!).getByRole("link", { name: "メンテナンスのお知らせ" }).getAttribute("href"),
    ).toBe("/notifications/notification_1");
    expect(items[0]!.textContent).toContain("お知らせ");
    expect(items[0]!.textContent).toContain("評価軸：開発");
    expect(items[0]!.textContent).toContain("2026/05/01 09:30 UTC");
    expect(items[0]!.textContent).toContain("未読");
    expect(
      within(items[1]!).getByRole("link", { name: "直接評価によるポイントの増減" }),
    ).toBeTruthy();
    expect(items[1]!.textContent).toContain("既読");
    expect(screen.getByText("未読3件")).toBeTruthy();
    expect(requests[0]).toEqual({});
  });

  it("お知らせのタイトルは、選択中の言語がなければもう一方の言語で表示する", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockNotifications([announcementNotification({ title: { ja: "日本語だけ" } })], 1);
    renderRoute("/notifications", { language: "en" });

    expect(await screen.findByRole("link", { name: "日本語だけ" })).toBeTruthy();
  });

  it("既読状態・種類・検索語で絞り込み、条件をURLと要求に書く", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    const requests = mockNotifications([], 0);
    const { router } = renderRoute("/notifications");

    const main = await screen.findByRole("main");
    await user.click(await within(main).findByRole("checkbox", { name: "お知らせ" }));
    await user.type(within(main).getByRole("searchbox", { name: "検索語" }), "メンテ");
    await user.click(within(main).getByRole("button", { name: "検索" }));

    await waitFor(() =>
      expect(requests.at(-1)).toEqual({ notificationTypes: ["ANNOUNCEMENT"], q: "メンテ" }),
    );
    expect(router.state.location.search).toEqual({ types: "ANNOUNCEMENT", q: "メンテ" });
    expect(await screen.findByText("該当する通知はありません。")).toBeTruthy();
  });

  it("URLの条件とページで取得する", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    const requests = mockNotifications([], 0);
    renderRoute("/notifications?read=UNREAD&types=POINT_RESULT&page=2");

    // ヘッダーの通知の入口は、既定の条件で未読の総数を取得する。
    await waitFor(() =>
      expect(requests).toContainEqual({
        readFilter: "UNREAD",
        notificationTypes: ["POINT_RESULT"],
        page: 2,
      }),
    );
  });

  it("すべて既読にすると、未読の総数を取得し直して完了を伝える", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    let unreadCount = 2;
    mockApi("/me/notifications", () =>
      HttpResponse.json(bodyOf([announcementNotification()], { unreadCount })),
    );
    const readAll = mockApi("/me/notifications/read-all", () => {
      unreadCount = 0;
      return HttpResponse.json(bodyOf({ unreadCount: 0 }));
    });
    renderRoute("/notifications");

    await user.click(await screen.findByRole("button", { name: "すべて既読にする" }));

    const notice = await screen.findByText("すべての通知を既読にしました。");
    await waitFor(() => expect(document.activeElement?.contains(notice)).toBe(true));
    expect(readAll).toEqual([{}]);
    expect(await screen.findByText("未読0件")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "すべて既読にする" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("既読の通知を一覧から未読に戻すと、完了を伝え、ヘッダーの未読の総数を取得し直す", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    let notification = pointResultNotification();
    mockApi("/me/notifications", () =>
      HttpResponse.json(
        bodyOf([notification], { unreadCount: notification.readAt === null ? 1 : 0 }),
      ),
    );
    const changes = mockApi("/me/notifications/notification_2", () => {
      notification = { ...notification, readAt: null };
      return HttpResponse.json(
        bodyOf({ notificationId: "notification_2", readAt: null, unreadCount: 1 }),
      );
    });
    renderRoute("/notifications");

    await user.click(
      await screen.findByRole("button", { name: "「直接評価によるポイントの増減」を未読に戻す" }),
    );

    const notice = await screen.findByText("未読に戻しました。");
    await waitFor(() => expect(notice.closest("[tabindex='-1']")).toBe(document.activeElement));
    expect(changes).toEqual([{ read: false }]);
    expect(
      await within(screen.getByRole("banner")).findByRole("link", { name: "通知（未読1件）" }),
    ).toBeTruthy();
  });

  it("未ログインでは、ログインを案内する", async () => {
    renderRoute("/notifications");

    const main = await screen.findByRole("main");
    expect(await within(main).findByRole("button", { name: "ログイン" })).toBeTruthy();
    expect(within(main).queryByRole("list", { name: "通知の一覧" })).toBeNull();
  });
});
