import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import { spyDocumentReload } from "../../test/support/document-reload";
import { mockSignedIn, server } from "../../test/support/msw-server";
import { renderRoute } from "../../test/support/render-route";

/**
 * 個別のログアウトの要求を受け取り、送ったトークンを記録する。
 */
function captureRevoke() {
  const tokens: unknown[] = [];
  server.use(
    http.post("/api/auth/multi-session/revoke", async ({ request }) => {
      tokens.push(await request.json());
      return HttpResponse.json({ status: true });
    }),
  );
  return tokens;
}

/**
 * 指定した名前のアカウントの行を返す。
 */
async function findAccountRow(name: string) {
  const main = await screen.findByRole("main");
  return (await within(main).findByText(name)).closest("li")!;
}

/**
 * アカウントの選択画面の、選択とログアウトを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#複数のpointsアカウントの切り替え
 * @see ./select.tsx
 */
describe("アカウントの選択画面", () => {
  it("現在のアカウントの行に選択中の印を表示し、各行のボタンをその行のアカウントと結び付ける", async () => {
    const current = { id: "user_1", name: "山田" };
    mockSignedIn(current, [current, { id: "user_2", name: "佐藤" }]);
    renderRoute("/account/select");

    expect((await findAccountRow("山田")).textContent).toContain("選択中");
    expect((await findAccountRow("佐藤")).textContent).not.toContain("選択中");
    expect(screen.getByRole("button", { name: "ログアウト", description: /佐藤/ })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "このアカウントで続ける", description: /山田/ }),
    ).toBeTruthy();
  });

  it("現在のアカウントをログアウトし、ほかが残れば、選択画面を読み込み直す", async () => {
    const user = userEvent.setup();
    const reload = spyDocumentReload();
    const tokens = captureRevoke();
    const current = { id: "user_1", name: "山田" };
    mockSignedIn(current, [current, { id: "user_2", name: "佐藤" }]);
    renderRoute("/account/select");

    await user.click(
      within(await findAccountRow("山田")).getByRole("button", { name: "ログアウト" }),
    );

    await expect.poll(() => reload.mock.calls).toEqual([["/account/select"]]);
    expect(tokens).toEqual([{ sessionToken: "token-user_1" }]);
  });

  it("最後のアカウントをログアウトすると、公開のホームを読み込み直す", async () => {
    const user = userEvent.setup();
    const reload = spyDocumentReload();
    captureRevoke();
    mockSignedIn({ id: "user_1", name: "山田" });
    renderRoute("/account/select");

    await user.click(
      within(await findAccountRow("山田")).getByRole("button", { name: "ログアウト" }),
    );

    await expect.poll(() => reload.mock.calls).toEqual([["/"]]);
  });

  it("ほかのアカウントをログアウトすると、画面を変えずに一覧から外す", async () => {
    const user = userEvent.setup();
    const reload = spyDocumentReload();
    captureRevoke();
    const current = { id: "user_1", name: "山田" };
    mockSignedIn(current, [current, { id: "user_2", name: "佐藤" }]);
    renderRoute("/account/select");
    const row = await findAccountRow("佐藤");
    // 標準の一覧は、ログアウトしたアカウントを返さなくなる。
    mockSignedIn(current);

    await user.click(within(row).getByRole("button", { name: "ログアウト" }));

    await expect.poll(() => within(screen.getByRole("main")).queryByText("佐藤")).toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it("英語では、初回登録の表示名を英語で示す", async () => {
    mockSignedIn({ id: "user_1", name: "仮ユーザー" });
    renderRoute("/account/select", { language: "en" });

    expect((await findAccountRow("Provisional user")).textContent).toContain("user_1");
  });
});
