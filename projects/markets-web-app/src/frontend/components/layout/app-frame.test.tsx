import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse } from "msw/http";
import { describe, expect, it, vi } from "vite-plus/test";

import { mockApi, mockRoute, pageResponse } from "../../test/support/mock-api.ts";
import { mockAuth } from "../../test/support/mock-auth.ts";
import { renderApp, renderComponent } from "../../test/support/render-app.tsx";
import { AppFrame } from "./app-frame.tsx";

const ACCOUNTS = [{ userId: "user-a", name: "青葉" }];

function getLinkNames(container: HTMLElement) {
  return within(container)
    .getAllByRole("link")
    .map((link) => link.getAttribute("aria-label") ?? link.textContent);
}

describe("共通の枠", () => {
  it("未ログインのヘッダーには、本人用の入口を置かない", async () => {
    mockAuth();
    await renderApp("/help");
    const header = screen.getByRole("banner");
    await within(header).findByRole("button", { name: "ログイン" });
    expect(getLinkNames(header)).toEqual([
      "Freeism Markets",
      "オークションを探す",
      "オークションを探す",
      "ドキュメント",
    ]);
  });

  it("ログイン中のヘッダーに、本人用の入口と未読件数を表示する", async () => {
    mockAuth({ accounts: ACCOUNTS });
    mockApi("QUERY", "/me/notifications", () => pageResponse([], { unreadCount: 2 }));
    await renderApp("/docs");
    const header = within(screen.getByRole("banner"));
    expect(await header.findByRole("link", { name: "通知（未読2件）" })).toBeTruthy();
    expect(header.getByRole("link", { name: "出品" })).toBeTruthy();
    expect(header.getByRole("link", { name: "履歴" })).toBeTruthy();
    expect(header.getByRole("link", { current: "page" }).textContent).toBe("ドキュメント");
  });

  it("画面を移ると、30秒より前に取得した未読件数を取り直す", async () => {
    mockAuth({ accounts: ACCOUNTS });
    let unreadCount = 1;
    const calls = mockApi("QUERY", "/me/notifications", () => pageResponse([], { unreadCount }));
    const { router } = await renderApp("/help");
    const header = within(screen.getByRole("banner"));
    await header.findByRole("link", { name: "通知（未読1件）" });

    unreadCount = 2;
    await router.navigate({ to: "/docs" });
    await screen.findByRole("heading", { name: "ドキュメント" });
    expect(calls).toHaveLength(1);

    const later = Date.now() + 31_000;
    const clock = vi.spyOn(Date, "now").mockReturnValue(later);
    await router.navigate({ to: "/terms" });
    expect(await header.findByRole("link", { name: "通知（未読2件）" })).toBeTruthy();
    clock.mockRestore();
  });

  it("メニューを開き、項目を選ぶかEscapeで閉じる", async () => {
    mockAuth({ accounts: ACCOUNTS });
    const { user, router } = await renderApp("/help");
    const open = screen.getByRole("button", { name: "メニューを開く" });

    await user.click(open);
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(open);

    await user.click(open);
    const dialog = await screen.findByRole("dialog");
    expect(getLinkNames(dialog)).toEqual([
      "通知",
      "ホーム",
      "オークションを探す",
      "出品",
      "出品履歴",
      "入札履歴",
      "決済履歴",
      "ウォッチリスト",
      "落札証明の検証",
      "設定",
      "ドキュメント",
    ]);
    await user.click(within(dialog).getByRole("link", { name: "ドキュメント" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/docs"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("手続きの画面のヘッダーには、アカウントのメニューと通知を置かない", async () => {
    mockAuth({ accounts: ACCOUNTS });
    await renderApp("/account/select");
    await screen.findByText("選択中");
    const header = within(screen.getByRole("banner"));
    expect(header.queryByRole("button", { name: /アカウントのメニュー/ })).toBeNull();
    expect(header.queryByRole("link", { name: "通知" })).toBeNull();
    expect(header.getByRole("link", { name: "ドキュメント" })).toBeTruthy();
  });

  it("言語を切り替えると、画面全体の文言と`<html lang>`を変えて保存する", async () => {
    mockAuth();
    const { user } = await renderApp("/unknown");
    await screen.findByRole("heading", { name: "ページが見つかりません" });
    await user.click(within(screen.getByRole("banner")).getByRole("button", { name: "English" }));

    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Terms of Service" })).toBeTruthy();
    expect(document.documentElement.lang).toBe("en");
    expect(localStorage.getItem("freeism-language")).toBe("en");
  });

  it("ログインの状態を確かめられなければ、案内して、やり直せる", async () => {
    mockAuth({ accounts: ACCOUNTS });
    const recovered = { isRecovered: false };
    mockRoute("GET", "/api/auth/get-session", () =>
      recovered.isRecovered ? HttpResponse.json(null) : new HttpResponse(null, { status: 500 }),
    );
    const { user } = await renderApp("/");
    const reload = await screen.findByRole("button", { name: "再読み込み" });
    recovered.isRecovered = true;
    await user.click(reload);
    expect(
      await screen.findByRole("heading", { name: "ポイントで競り、必要な人へ届ける" }),
    ).toBeTruthy();
  });
});

describe("画面を使える人", () => {
  it("本人用の画面を未ログインで開くと、中身を描画せず、ログインの入口を示す", async () => {
    mockAuth();
    const { user } = await renderComponent(<AppFrame>本人の内容</AppFrame>, { access: "user" });
    await screen.findByText("この画面を使うには、ログインしてください。");
    expect(screen.queryByText("本人の内容")).toBeNull();
    await user.click(within(screen.getByRole("main")).getByRole("button", { name: "ログイン" }));
    expect(await screen.findByRole("dialog", { name: "ログイン" })).toBeTruthy();
  });

  it.each([
    ["user", "admin", "この画面を使う権限がありません。"],
    ["appAdmin", "admin", "画面の内容"],
    ["user", "user", "画面の内容"],
  ] as const)("%sが%s用の画面を開くと、「%s」を表示する", async (role, access, expected) => {
    mockAuth({ accounts: [{ ...ACCOUNTS[0]!, role }] });
    await renderComponent(<AppFrame>画面の内容</AppFrame>, { access });
    expect((await screen.findByText(expected)).closest("main")).toBeTruthy();
    expect(screen.queryAllByText("画面の内容")).toHaveLength(expected === "画面の内容" ? 1 : 0);
  });
});
