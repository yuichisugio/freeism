import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import { spyDocumentReload } from "../test/support/document-reload";
import { mockSignedIn, server } from "../test/support/msw-server";
import { renderRoute } from "../test/support/render-route";

/**
 * ヘッダーのアカウントのメニューを開き、メニューを返す。
 */
async function openAccountMenu(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole("button", { name: `アカウントのメニュー: ${name}` }));
  return screen.findByRole("menu");
}

/**
 * ヘッダーのアカウントのメニューの一覧・切替・追加の上限・ログアウトを確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#複数のpointsアカウントの切り替え
 * @see ./account-menu.tsx
 */
describe("アカウントのメニュー", () => {
  it("ログイン中のアカウントを、名前順・同じ名前はユーザーID順に並べ、現在のアカウントを選択中とする", async () => {
    const user = userEvent.setup();
    const current = { id: "user_c", name: "Bob" };
    mockSignedIn(current, [
      current,
      { id: "user_b", name: "Alice" },
      { id: "user_a", name: "Alice" },
    ]);
    renderRoute("/terms");

    const menu = await openAccountMenu(user, "Bob");

    const accountItems = within(menu).getAllByRole("menuitemradio");
    expect(accountItems.map((item) => item.textContent)).toEqual([
      "AliceユーザーID：user_a",
      "AliceユーザーID：user_b",
      "BobユーザーID：user_c",
    ]);
    expect(accountItems.map((item) => item.getAttribute("aria-checked"))).toEqual([
      "false",
      "false",
      "true",
    ]);
  });

  it("英語では、初回登録の表示名をボタンとアカウントの一覧で英語で示す", async () => {
    const user = userEvent.setup();
    const current = { id: "user_1", name: "仮ユーザー" };
    mockSignedIn(current);
    renderRoute("/terms", { language: "en" });

    await user.click(await screen.findByRole("button", { name: "Account menu: Provisional user" }));
    const menu = await screen.findByRole("menu");

    expect(within(menu).getByRole("menuitemradio", { name: /Provisional user/ })).toBeTruthy();
  });

  it("10件ログイン中なら、追加を止めてログアウトを案内する", async () => {
    const user = userEvent.setup();
    const accounts = Array.from({ length: 10 }, (_, index) => ({
      id: `user_${index}`,
      name: `利用者${index}`,
    }));
    mockSignedIn(accounts[0]!, accounts);
    renderRoute("/terms");

    const menu = await openAccountMenu(user, "利用者0");

    const addItem = within(menu).getByRole("menuitem", { name: /アカウントを追加/ });
    expect(addItem.getAttribute("aria-disabled")).toBe("true");
    expect(addItem.textContent).toContain("追加できるのは10件までです");
  });

  it("切り替えると、ほかのタブへ知らせてから、切替先のホームを読み込み直す", async () => {
    const user = userEvent.setup();
    const reload = spyDocumentReload();
    const tokens: unknown[] = [];
    server.use(
      http.post("/api/auth/multi-session/set-active", async ({ request }) => {
        tokens.push(await request.json());
        return HttpResponse.json({ session: {}, user: {} });
      }),
    );
    const current = { id: "user_1", name: "山田" };
    mockSignedIn(current, [current, { id: "user_2", name: "佐藤" }]);
    renderRoute("/terms");

    await user.click(
      within(await openAccountMenu(user, "山田")).getByRole("menuitemradio", { name: /佐藤/ }),
    );

    await expect.poll(() => reload.mock.calls).toEqual([["/"]]);
    expect(tokens).toEqual([{ sessionToken: "token-user_2" }]);
    expect(localStorage.getItem("better-auth.message")).toContain('"event":"session"');
  });

  it("切替先のログインが期限切れなら、一覧から外して再ログインを案内し、現在のアカウントを維持する", async () => {
    const user = userEvent.setup();
    const reload = spyDocumentReload();
    server.use(
      http.post("/api/auth/multi-session/set-active", () =>
        HttpResponse.json(
          { code: "INVALID_SESSION_TOKEN", message: "Invalid session token" },
          { status: 401 },
        ),
      ),
    );
    const current = { id: "user_1", name: "山田" };
    mockSignedIn(current, [current, { id: "user_2", name: "佐藤" }]);
    renderRoute("/terms");

    await user.click(
      within(await openAccountMenu(user, "山田")).getByRole("menuitemradio", { name: /佐藤/ }),
    );

    expect((await screen.findByRole("alert")).textContent).toContain("期限切れ");
    const menu = await openAccountMenu(user, "山田");
    expect(within(menu).queryByRole("menuitemradio", { name: /佐藤/ })).toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it("全アカウントをログアウトすると、公開のホームを読み込み直す", async () => {
    const user = userEvent.setup();
    const reload = spyDocumentReload();
    let signOutRequests = 0;
    server.use(
      http.post("/api/auth/sign-out", () => {
        signOutRequests += 1;
        return HttpResponse.json({ success: true });
      }),
    );
    mockSignedIn({ id: "user_1", name: "山田" });
    renderRoute("/terms");

    await user.click(
      within(await openAccountMenu(user, "山田")).getByRole("menuitem", {
        name: "このブラウザの全アカウントをログアウト",
      }),
    );

    await expect.poll(() => reload.mock.calls).toEqual([["/"]]);
    expect(signOutRequests).toBe(1);
  });

  it("ログアウトの通信が失敗したら、読み込み直さずに失敗を案内する", async () => {
    const user = userEvent.setup();
    const reload = spyDocumentReload();
    server.use(
      http.post("/api/auth/sign-out", () =>
        HttpResponse.json({ code: "INTERNAL_SERVER_ERROR" }, { status: 500 }),
      ),
    );
    mockSignedIn({ id: "user_1", name: "山田" });
    renderRoute("/terms");

    await user.click(
      within(await openAccountMenu(user, "山田")).getByRole("menuitem", {
        name: "このブラウザの全アカウントをログアウト",
      }),
    );

    expect((await screen.findByRole("alert")).textContent).toContain("操作できませんでした");
    expect(reload).not.toHaveBeenCalled();
  });
});
