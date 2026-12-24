import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { spyDocumentReload } from "../test/support/document-reload";
import { mockSignedIn, server } from "../test/support/msw-server";
import { renderRoute } from "../test/support/render-route";
import { resetViewport, setPhoneViewport } from "../test/support/viewport";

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
 * 本人の残高の応答を、指定した評価軸の一覧にする。
 */
function mockPointBalances(criteria: { id: string; name: string }[]) {
  server.use(
    http.all("/api/v1/me/point-balances", () =>
      HttpResponse.json({
        data: criteria.map(({ id, name }) => ({
          evaluationCriterionId: id,
          name,
          status: "ACTIVE",
          minimumUnit: "1",
          balance: "10",
        })),
        meta: { requestId: "req_1" },
      }),
    ),
  );
}

/**
 * 本人の未読の通知の総数を返す。
 */
function mockUnreadCount(unreadCount: number) {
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
          unreadCount,
        },
      }),
    ),
  );
}

/**
 * ログイン中のサイドバーを返す。
 */
const findSidebar = async () => {
  await screen.findByRole("button", { name: "アカウントのメニュー: 山田" });
  return screen.getByRole("navigation", { name: "サイト内の移動" });
};

afterEach(resetViewport);

/**
 * 全画面に共通するサイドバー・ヘッダー・フッターを、表示と言語の切替で確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 * @see ./app-shell.tsx
 */
describe("共通の枠", () => {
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

  it("ログイン中は、ヘッダーの代わりにサイドバーへ、各画面・評価軸・設定・アカウントのメニューを並べる", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockPointBalances([{ id: "ec_1", name: "開発" }]);
    renderRoute("/terms");

    const sidebar = await findSidebar();
    await within(sidebar).findByRole("link", { name: "開発" });
    expect(
      within(sidebar)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual([
      "/",
      "/notifications",
      "/",
      "/settings/points?tab=history",
      "/settings/exchange",
      "/settings/transfer",
      "/settings/managed",
      "/criteria/ec_1",
      "/settings",
      "/docs",
    ]);
    expect(within(sidebar).getByRole("button", { name: "検索" })).toBeTruthy();
    expect(within(sidebar).getByRole("button", { name: "English" })).toBeTruthy();
    expect(screen.queryByRole("banner")).toBeNull();
  });

  it.each([
    ["/settings/points?tab=history", "履歴"],
    ["/settings/points?tab=history&kind=TRANSFER", "履歴"],
    ["/settings/points", "設定"],
    ["/settings/exchange", "交換"],
    ["/criteria/new", "管理"],
    ["/criteria/ec_1/manage", "管理"],
    ["/criteria/ec_1/exchange-rates", "開発"],
    ["/docs/usage", "ドキュメント"],
  ])("%sでは、サイドバーの「%s」だけを表示中の項目として示す", async (path, name) => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockPointBalances([{ id: "ec_1", name: "開発" }]);
    renderRoute(path);

    const sidebar = await findSidebar();
    await waitFor(() =>
      expect(
        within(sidebar)
          .getAllByRole("link")
          .filter((link) => link.getAttribute("aria-current") === "page")
          .map((link) => link.textContent),
      ).toEqual([name]),
    );
  });

  it("未読の通知があれば、サイドバーの通知の項目に未読の総数を示す", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    mockUnreadCount(120);
    renderRoute("/terms");

    const link = await within(await findSidebar()).findByRole("link", {
      name: "通知（未読120件）",
    });
    expect(link.getAttribute("href")).toBe("/notifications");
    expect(link.textContent).toBe("通知99+");
  });

  it("スマートフォンの幅では、ヘッダーのボタンでメニューを開き、項目を選ぶと閉じて画面を移る", async () => {
    setPhoneViewport();
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    mockUnreadCount(2);
    const { router } = renderRoute("/terms");

    expect(await screen.findByRole("link", { name: "通知（未読2件）" })).toBeTruthy();
    const header = screen.getByRole("banner");
    expect(within(header).getByRole("button", { name: "検索" })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "サイト内の移動" })).toBeNull();

    await user.click(within(header).getByRole("button", { name: "メニューを開く" }));
    const menu = await screen.findByRole("dialog", { name: "メニュー" });
    await user.click(within(menu).getByRole("link", { name: "ドキュメント" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(router.state.location.pathname).toBe("/docs");
  });

  it("スマートフォンの幅のメニューは、表示中のホームのロゴを押しても閉じる", async () => {
    setPhoneViewport();
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    renderRoute("/");

    await user.click(await screen.findByRole("button", { name: "メニューを開く" }));
    const menu = await screen.findByRole("dialog", { name: "メニュー" });
    await user.click(within(menu).getByRole("link", { name: "Freeism Points ホーム" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("スマートフォンの幅のメニューは、閉じるボタンとEscapeで閉じる", async () => {
    setPhoneViewport();
    const user = userEvent.setup();
    mockSignedIn({ id: "user_1", name: "山田" });
    renderRoute("/terms");

    const openButton = await screen.findByRole("button", { name: "メニューを開く" });
    await user.click(openButton);
    const menu = await screen.findByRole("dialog", { name: "メニュー" });
    await user.click(within(menu).getByRole("button", { name: "閉じる" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(openButton);
    await screen.findByRole("dialog", { name: "メニュー" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("アカウントの選択のような手続きの画面では、ログイン中もヘッダーを表示する", async () => {
    mockSignedIn({ id: "user_1", name: "山田" });
    renderRoute("/account/select");

    await screen.findByText("山田");
    expect(screen.getByRole("banner")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "ログイン" })).toBeNull();
    expect(screen.queryByRole("button", { name: "アカウントのメニュー: 山田" })).toBeNull();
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

    await findSidebar();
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
