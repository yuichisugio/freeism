import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse } from "msw/http";
import { describe, expect, it } from "vite-plus/test";

import { mockRoute } from "../../test/support/mock-api.ts";
import { mockAuth } from "../../test/support/mock-auth.ts";
import { recordPageLoads, renderApp } from "../../test/support/render-app.tsx";

function mockLoginMethods() {
  mockAuth({ accounts: [{ userId: "user-a", name: "青葉" }] });
  const toAccount = (providerId: string, createdAt: string) => ({
    id: `account-${providerId}`,
    providerId,
    accountId: "1",
    userId: "user-a",
    scopes: [],
    createdAt,
    updatedAt: createdAt,
  });
  mockRoute("GET", "/api/auth/list-accounts", () =>
    HttpResponse.json([
      toAccount("google", "2026-12-01T01:20:00.000Z"),
      toAccount("points-main", "2026-12-02T01:20:00.000Z"),
      toAccount("accounts", "2026-12-03T01:20:00.000Z"),
    ]),
  );
}

describe("ログイン手段の設定", () => {
  it("GoogleとGitHubのログイン手段だけを、追加した日時と並べる", async () => {
    mockLoginMethods();
    await renderApp("/settings/login-methods");
    const list = within(await screen.findByRole("list", { name: "ログイン手段" }));
    const items = list.getAllByRole("listitem");
    expect(items).toHaveLength(1);
    expect(items[0]!.textContent).toContain("Google");
    expect(items[0]!.textContent).toContain("2026/12/01 10:20");
  });

  it("本人へのログイン手段の追加を始め、開始元のURLへ戻す", async () => {
    mockLoginMethods();
    const loads = recordPageLoads();
    const links = mockRoute("POST", "/api/auth/link-social", () =>
      HttpResponse.json({ url: "https://github.example/authorize", redirect: true }),
    );
    const { user } = await renderApp("/settings/login-methods");
    await user.click(await screen.findByRole("button", { name: "GitHubを追加" }));
    await waitFor(() => expect(loads).toEqual(["https://github.example/authorize"]));
    expect(links[0]!.body).toMatchObject({
      provider: "github",
      callbackURL: "http://localhost:3001/settings/login-methods?linkResult=LINKED",
      errorCallbackURL: "http://localhost:3001/settings/login-methods",
    });
  });

  it("追加の結果と、開始の失敗を案内する", async () => {
    mockLoginMethods();
    mockRoute("POST", "/api/auth/link-social", () =>
      HttpResponse.json(
        { message: "Too many requests. Please try again later." },
        { status: 429, headers: { "Retry-After": "7" } },
      ),
    );
    const { user, router } = await renderApp("/settings/login-methods?linkResult=LINKED");
    expect(await screen.findByText("ログイン手段を追加しました。")).toBeTruthy();
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    await user.click(screen.getByRole("button", { name: "Googleを追加" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("操作の回数が多すぎます。");
    expect(alert.textContent).toContain("7秒");
  });

  it("別の本人のログイン手段は追加できないことを、エラーコードと示す", async () => {
    mockLoginMethods();
    await renderApp("/settings/login-methods?error=account_already_linked_to_different_user");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("別のMarketsのアカウント");
    expect(alert.textContent).toContain("account_already_linked_to_different_user");
  });
});
