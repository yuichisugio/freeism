import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse } from "msw/http";
import { describe, expect, it } from "vite-plus/test";

import type { AccountsConnection } from "../../../shared/contracts/accounts-connections.ts";
import { dataResponse, mockApi, mockRoute, problemResponse } from "../../test/support/mock-api.ts";
import { mockAuth } from "../../test/support/mock-auth.ts";
import { recordPageLoads, renderApp } from "../../test/support/render-app.tsx";

const GITHUB = {
  service: "GitHub",
  accountName: "aoba",
  url: "https://github.com/aoba",
  verifiedAt: "2026-12-01T01:20:00.000Z",
};
const FETCHED: AccountsConnection = {
  accountsConnectionId: "connection-a",
  accountsUserId: "accounts-user-a",
  verifiedAccounts: [
    GITHUB,
    { ...GITHUB, service: null, accountName: null, url: "https://example.com/me" },
    { ...GITHUB, service: "X", accountName: null, url: null },
  ],
};
const NOT_FETCHED: AccountsConnection = {
  accountsConnectionId: "connection-b",
  accountsUserId: "accounts-user-b",
  verifiedAccounts: null,
};

/** 連携を持つAPI。戻り値は、更新の要求。 */
function mockConnections(initial: AccountsConnection[]) {
  let connections = initial;
  mockAuth({ accounts: [{ userId: "user-a", name: "青葉" }] });
  mockApi("QUERY", "/me/accounts-connections", () => dataResponse(connections));
  mockRoute("POST", "/api/auth/unlink-account", ({ body }) => {
    const { accountId } = body as { accountId: string };
    connections = connections.filter((item) => item.accountsConnectionId !== accountId);
    return HttpResponse.json({ status: true });
  });
  return mockApi("POST", "/me/accounts-connections/:id/refreshes", ({ params }) => {
    connections = connections.map((item) =>
      item.accountsConnectionId === params.id ? { ...item, verifiedAccounts: [GITHUB] } : item,
    );
    return dataResponse(connections.find((item) => item.accountsConnectionId === params.id));
  });
}

const findConnection = async (name: string) =>
  within(await screen.findByRole("article", { name: new RegExp(name) }));

describe("Accounts連携の設定", () => {
  it("連携したAccountsユーザーごとに、取得済みの外部アカウントを示す", async () => {
    const refreshes = mockConnections([
      FETCHED,
      NOT_FETCHED,
      {
        accountsConnectionId: "connection-c",
        accountsUserId: "accounts-user-c",
        verifiedAccounts: [],
      },
    ]);
    await renderApp("/settings/accounts-connection");
    const fetched = await findConnection("accounts-user-a");
    const [github, unknown, unnamed] = fetched.getAllByRole("listitem").map((li) => li.textContent);
    expect(github).toContain("GitHub");
    expect(github).toContain("aoba");
    expect(github).toContain("2026/12/01 10:20");
    expect(unknown).toContain("不明なサービス");
    expect(unknown).toContain("https://example.com/me");
    expect(unnamed).toContain("名前なし");
    const notFetched = await findConnection("accounts-user-b");
    expect(notFetched.getByText("外部アカウントは、まだ取得していません。")).toBeTruthy();
    const empty = await findConnection("accounts-user-c");
    expect(empty.getByText("表示する外部アカウントはありません。")).toBeTruthy();
    expect(refreshes).toHaveLength(0);
  });

  it("公開されることを説明してから、連携を始める", async () => {
    mockConnections([]);
    const loads = recordPageLoads();
    const links = mockRoute("POST", "/api/auth/link-social", () =>
      HttpResponse.json({ url: "https://accounts.example/authorize", redirect: true }),
    );
    const { user } = await renderApp("/settings/accounts-connection");
    expect(await screen.findByText("連携しているAccountsのユーザーはありません。")).toBeTruthy();
    expect(screen.getByText(/公開プロフィールで誰にでも表示されます/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Accountsへ進む" }));
    await waitFor(() => expect(loads).toEqual(["https://accounts.example/authorize"]));
    expect(links[0]!.body).toMatchObject({
      provider: "accounts",
      callbackURL: "/settings/accounts-connection?linkResult=LINKED",
      errorCallbackURL: "/settings/accounts-connection",
    });
  });

  it("Accountsが応答せず始められなければ、利用できないと案内する", async () => {
    mockConnections([]);
    mockRoute("POST", "/api/auth/link-social", () =>
      HttpResponse.json({ code: "DEPENDENCY_UNAVAILABLE", message: "x" }, { status: 503 }),
    );
    const { user } = await renderApp("/settings/accounts-connection");
    await user.click(await screen.findByRole("button", { name: "Accountsへ進む" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "連携しているサービスを利用できませんでした。",
    );
  });

  it("連携から戻ったら、すべての連携の外部アカウントを1回ずつ取得する", async () => {
    const refreshes = mockConnections([FETCHED, NOT_FETCHED]);
    const { router } = await renderApp("/settings/accounts-connection?linkResult=LINKED");
    expect(await screen.findByText("Accountsと連携しました。")).toBeTruthy();
    const second = await findConnection("accounts-user-b");
    expect(await second.findByText("aoba")).toBeTruthy();
    expect(refreshes.map(({ params }) => params.id)).toEqual(["connection-a", "connection-b"]);
    // 再読み込みで繰り返さないように、URLから消し、案内は残す。
    expect(router.state.location.search).toEqual({});
    expect(screen.getByText("Accountsと連携しました。")).toBeTruthy();
  });

  it("情報を更新する。取得できない連携は、保存済みの内容を残して失敗を示す", async () => {
    mockConnections([FETCHED, NOT_FETCHED]);
    const { user } = await renderApp("/settings/accounts-connection");
    await findConnection("accounts-user-a");
    mockApi("POST", "/me/accounts-connections/connection-a/refreshes", () =>
      problemResponse(503, "DEPENDENCY_UNAVAILABLE"),
    );
    await user.click(screen.getByRole("button", { name: "情報を更新" }));
    const failed = await findConnection("accounts-user-a");
    expect((await failed.findByRole("alert")).textContent).toContain(
      "連携しているサービスを利用できませんでした。",
    );
    expect(failed.getByText("https://example.com/me")).toBeTruthy();
    expect(await (await findConnection("accounts-user-b")).findByText("aoba")).toBeTruthy();
    expect(screen.queryByText("情報を更新しました。")).toBeNull();
  });

  it("確認してから解除し、完了の案内へフォーカスを移す", async () => {
    mockConnections([FETCHED]);
    const { user } = await renderApp("/settings/accounts-connection");
    const connection = await findConnection("accounts-user-a");
    await user.click(connection.getByRole("button", { name: "解除" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "解除" }));
    const notice = await screen.findByText("Accounts連携を解除しました。");
    await waitFor(() => expect(notice.closest('[role="status"]')).toBe(document.activeElement));
    expect(await screen.findByText("連携しているAccountsのユーザーはありません。")).toBeTruthy();
  });
});
