import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import type { MyNotificationDetail } from "../../../shared/contracts/notifications";
import { bodyOf, mockApi, problemResponse } from "../../test/support/api-responses";
import { mockSignedIn, server } from "../../test/support/msw-server";
import {
  adminRoleChangeNotification,
  announcementNotification,
  pointResultNotification,
  targetStatusChangeNotification,
} from "../../test/support/notification-factories";
import { renderRoute } from "../../test/support/render-route";

/**
 * 通知の詳細の取得と、既読・未読の変更・削除を置き換える。
 * 取得は、最後に送った既読・未読の変更を反映した既読日時を返す。
 * ヘッダーの通知の入口の未読の総数も、この通知の既読状態に合わせて返す。
 * 送った既読・未読の変更と削除の要求の方法を、順に記録した配列を返す。
 */
function mockNotification(notification: MyNotificationDetail) {
  const changes: unknown[] = [];
  let readAt = notification.readAt;
  mockApi("/me/notifications", () =>
    HttpResponse.json(bodyOf([], { unreadCount: readAt === null ? 1 : 0 })),
  );
  server.use(
    http.all(`/api/v1/me/notifications/${notification.notificationId}`, async ({ request }) => {
      if (request.method === "QUERY") return HttpResponse.json(bodyOf({ ...notification, readAt }));
      if (request.method === "DELETE") {
        changes.push("DELETE");
        return new HttpResponse(null, { status: 204 });
      }
      const body = (await request.json()) as { read: boolean };
      changes.push(body);
      readAt = body.read ? "2026-05-03T00:00:00.000Z" : null;
      return HttpResponse.json(
        bodyOf({
          notificationId: notification.notificationId,
          readAt,
          unreadCount: readAt === null ? 1 : 0,
        }),
      );
    }),
  );
  return changes;
}

/**
 * 関連する画面の導線の名前と移動先を、表示の順に返す。
 */
function relatedLinks() {
  const section = screen.getByRole("heading", { name: "関連する画面" }).closest("section")!;
  return within(section)
    .getAllByRole("link")
    .map((link) => [link.textContent, link.getAttribute("href")]);
}

/**
 * 通知の詳細の画面の、表示・既読化・未読に戻す・削除を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知の閲覧と保存
 * @see ./$notificationId.tsx
 */
describe("通知の詳細", () => {
  it("お知らせの本文を改行を保って表示し、HTTPSのURLをリンクにし、未読なら開いたときに既読にする", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    const changes = mockNotification(announcementNotification());
    renderRoute("/notifications/notification_1");

    expect(
      await screen.findByRole("heading", { level: 1, name: "メンテナンスのお知らせ" }),
    ).toBeTruthy();
    const link = screen.getByRole("link", { name: "https://example.com/info" });
    expect(link.getAttribute("href")).toBe("https://example.com/info");
    expect(link.closest("p")?.textContent).toBe(
      "明日は停止します。\n詳しくは https://example.com/info を見てください。",
    );
    expect(screen.getByRole("link", { name: "開発" }).getAttribute("href")).toBe(
      "/criteria/criterion_1",
    );
    await waitFor(() => expect(changes).toEqual([{ read: true }]));
  });

  it("既読の通知は既読にし直さず、未読に戻せる", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    const changes = mockNotification(pointResultNotification());
    renderRoute("/notifications/notification_2");

    await user.click(await screen.findByRole("button", { name: "未読に戻す" }));

    expect(await screen.findByText("未読に戻しました。")).toBeTruthy();
    expect(changes).toEqual([{ read: false }]);
  });

  it("未読に戻した後に取得し直しても、同じ画面では既読にし直さず、サイドバーの未読の総数を取得し直す", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    const changes = mockNotification(announcementNotification());
    renderRoute("/notifications/notification_1");

    await waitFor(() => expect(changes).toEqual([{ read: true }]));
    const sidebar = screen.getByRole("navigation", { name: "サイト内の移動" });
    expect(await within(sidebar).findByRole("link", { name: "通知" })).toBeTruthy();
    await user.click(await screen.findByRole("button", { name: "未読に戻す" }));

    expect(await screen.findByText("未読に戻しました。")).toBeTruthy();
    expect(await screen.findByRole("link", { name: "通知（未読1件）" })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("button", { name: "未読に戻す" })).toBeNull());
    expect(changes).toEqual([{ read: true }, { read: false }]);
  });

  it("本文のURLのリンクには、日本語の続きと末尾の約物を含めない", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    const body =
      "See https://example.com/docs. (https://example.com/a), https://example.com/wiki/A_(b). https://example.com/infoを見て";
    mockNotification(
      announcementNotification({
        content: { ja: { title: "メンテナンスのお知らせ", body } },
      }),
    );
    renderRoute("/notifications/notification_1");

    const paragraph = (await screen.findByText(/^See /, { selector: "p" })) as HTMLElement;
    expect(
      within(paragraph)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual([
      "https://example.com/docs",
      "https://example.com/a",
      "https://example.com/wiki/A_(b)",
      "https://example.com/info",
    ]);
    expect(paragraph.textContent).toBe(body);
  });

  it("管理者に追加された通知は、タイトルに対象名を示し、対象の管理画面と管理対象の一覧へ導線を置く", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockNotification(adminRoleChangeNotification());
    renderRoute("/notifications/notification_3");

    expect(
      await screen.findByRole("heading", { level: 1, name: "開発の管理者に追加されました" }),
    ).toBeTruthy();
    expect(relatedLinks()).toEqual([
      ["開発", "/criteria/criterion_1/manage"],
      ["管理", "/settings/managed"],
    ]);
  });

  it("OAuthクライアントの管理者の変更の通知は、開発者向けの画面と管理対象の一覧へ導線を置く", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockNotification(
      adminRoleChangeNotification({
        targets: [{ type: "OAUTH_CLIENT", id: "client_1", name: "Markets" }],
      }),
    );
    renderRoute("/notifications/notification_3");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Marketsの管理者に追加されました" }),
    ).toBeTruthy();
    expect(relatedLinks()).toEqual([
      ["Markets", "/settings/developer"],
      ["管理", "/settings/managed"],
    ]);
  });

  it("OAuthクライアントの状態の変更の通知は、開発者向けの画面と許可したアプリの画面へ導線を置く", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockNotification(targetStatusChangeNotification());
    renderRoute("/notifications/notification_4");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Marketsの利用が停止されました" }),
    ).toBeTruthy();
    expect(relatedLinks()).toEqual([
      ["Markets", "/settings/developer"],
      ["許可したアプリ", "/settings/oauth-consents"],
    ]);
  });

  it("削除の通知には、対象への導線を置かない", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockNotification(
      targetStatusChangeNotification({
        targets: [{ type: "EVALUATION_CRITERION", id: "criterion_1", name: "開発" }],
        detail: { status: "DELETED" },
      }),
    );
    renderRoute("/notifications/notification_4");

    expect(
      await screen.findByRole("heading", { level: 1, name: "開発が削除されました" }),
    ).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "関連する画面" })).toBeNull();
    expect(screen.queryByRole("link", { name: "開発" })).toBeNull();
  });

  it("ポイントの結果は、評価軸ごとの増減を表示し、見られない評価軸は匿名で示す", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockNotification(pointResultNotification());
    renderRoute("/notifications/notification_2");

    expect(
      await screen.findByRole("heading", { level: 1, name: "直接評価によるポイントの増減" }),
    ).toBeTruthy();
    const amounts = screen.getByRole("list", { name: "評価軸ごとの増減" });
    expect(
      within(amounts)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["開開発+100", "非非公開の評価軸-2.5"]);
    expect(
      within(screen.getByRole("main")).getByRole("link", { name: "履歴" }).getAttribute("href"),
    ).toBe("/settings/points?tab=history");
  });

  it("削除を確認してから削除し、一覧へ戻って完了を伝える", async () => {
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    const changes = mockNotification(pointResultNotification());
    const { router } = renderRoute("/notifications/notification_2");

    await user.click(await screen.findByRole("button", { name: "削除" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "削除" }));

    expect(await screen.findByText("通知を削除しました。")).toBeTruthy();
    expect(router.state.location.pathname).toBe("/notifications");
    expect(changes).toEqual(["DELETE"]);
  });

  it("見つからない通知は、見つからない画面にする", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockApi("/me/notifications/missing", () =>
      problemResponse(404, { code: "RESOURCE_NOT_FOUND" }),
    );
    renderRoute("/notifications/missing");

    expect(
      await screen.findByRole("heading", { level: 1, name: "ページが見つかりません" }),
    ).toBeTruthy();
  });
});
