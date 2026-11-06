import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import { spyDocumentReload } from "../test/support/document-reload";
import { mockSignedIn, server } from "../test/support/msw-server";
import { renderRoute } from "../test/support/render-route";

/**
 * ほかのタブがセッションを変えたときの、Better Authの標準の知らせを送る。
 */
function notifyFromOtherTab() {
  act(() => {
    dispatchEvent(
      new StorageEvent("storage", {
        key: "better-auth.message",
        newValue: JSON.stringify({ event: "session", data: { trigger: "getSession" } }),
      }),
    );
  });
}

/**
 * 全画面に共通するヘッダーとフッターを、表示と言語の切替で確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 * @see ./app-shell.tsx
 */
describe("共通のヘッダーとフッター", () => {
  it("未ログインでは、検索・ドキュメント・言語の切替・ログインと、規約・ポリシー・ライセンスへのリンクを表示する", async () => {
    renderRoute("/terms");

    const header = await screen.findByRole("banner");
    expect(await within(header).findByRole("button", { name: "ログイン" })).toBeTruthy();
    expect(within(header).getByRole("navigation", { name: "サイト内の移動" })).toBeTruthy();
    expect(within(header).getByRole("button", { name: "検索" })).toBeTruthy();
    expect(within(header).getByRole("link", { name: "ドキュメント" })).toBeTruthy();
    expect(within(header).getByRole("button", { name: "English" })).toBeTruthy();
    const footer = screen.getByRole("contentinfo");
    expect(
      within(footer)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual(["/terms", "/privacy", "/licenses"]);
  });

  it("ログイン中は、通知への入口と、表示名のアカウントのメニューを表示する", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    renderRoute("/terms");

    const header = await screen.findByRole("banner");
    expect(
      await within(header).findByRole("button", { name: "アカウントのメニュー: 山田" }),
    ).toBeTruthy();
    expect(within(header).getByRole("link", { name: "通知" })).toBeTruthy();
    expect(within(header).queryByRole("button", { name: "ログイン" })).toBeNull();
  });

  it("未読の通知があれば、通知の入口に未読の総数を示す", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    server.use(
      http.all("/api/v1/me/notifications", () =>
        HttpResponse.json({
          data: [],
          meta: {
            requestId: "req_1",
            page: 1,
            pageSize: 20,
            hasPrevious: false,
            hasNext: false,
            unreadCount: 3,
          },
        }),
      ),
    );
    renderRoute("/terms");

    const header = await screen.findByRole("banner");
    const bell = await within(header).findByRole("link", { name: "通知（未読3件）" });
    expect(bell.getAttribute("href")).toBe("/notifications");
    expect(bell.textContent).toBe("3");
  });

  it("言語を切り替えると、ヘッダーと本文を切り替えた言語で表示する", async () => {
    const user = userEvent.setup();
    renderRoute("/terms");
    await screen.findByRole("button", { name: "ログイン" });

    await user.click(screen.getByRole("button", { name: "English" }));

    expect(screen.getByRole("heading", { level: 1, name: "Terms of Service" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "日本語" })).toBeTruthy();
    expect(document.documentElement.lang).toBe("en");
  });

  it("ほかのタブで本人が変わったと知らされると、画面全体を読み込み直してホームを表示する", async () => {
    const reload = spyDocumentReload();
    mockSignedIn({ id: "user_1", name: "山田" });
    renderRoute("/terms");
    await screen.findByRole("button", { name: "アカウントのメニュー: 山田" });

    mockSignedIn({ id: "user_2", name: "佐藤" });
    notifyFromOtherTab();

    await expect.poll(() => reload.mock.calls).toEqual([["/"]]);
  });

  it("最初のセッションの取得が失敗した後に、取り直してログイン中と分かっても、読み込み直さない", async () => {
    const reload = spyDocumentReload();
    let failedRequests = 0;
    server.use(
      http.get("/api/auth/get-session", () => {
        failedRequests += 1;
        return HttpResponse.json(null, { status: 500 });
      }),
    );
    renderRoute("/terms");
    await expect.poll(() => failedRequests).toBeGreaterThan(0);

    mockSignedIn({ id: "user_1", name: "山田" });
    notifyFromOtherTab();

    const header = await screen.findByRole("banner");
    await within(header).findByRole("button", { name: "アカウントのメニュー: 山田" });
    // 本人が分かった後の読み込み直しは非同期のため、移動の処理が終わるまで待つ。
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(reload).not.toHaveBeenCalled();
  });

  it("本文へ移るリンクは、画面を移らずに本文へフォーカスを移す", async () => {
    const user = userEvent.setup();
    renderRoute("/terms");
    await screen.findByRole("button", { name: "ログイン" });

    await user.click(screen.getByRole("link", { name: "本文へ移動" }));

    expect(document.activeElement).toBe(screen.getByRole("main"));
  });
});
