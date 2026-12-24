import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { dataResponse, mockApi, problemResponse } from "../../test/support/mock-api.ts";
import { mockAuth } from "../../test/support/mock-auth.ts";
import { recordPageLoads, renderApp } from "../../test/support/render-app.tsx";

const CLOSED = { userId: "user-a", name: "仮ユーザー", profileStatus: "CLOSED" } as const;

describe("アカウントの再開", () => {
  it("退会済みの本人が再開を確定すると、設定の画面へ移る", async () => {
    const auth = mockAuth({ accounts: [CLOSED] });
    mockApi("QUERY", "/users/:id", () => problemResponse(404, "RESOURCE_NOT_FOUND"));
    mockApi("POST", "/me/reopening", () => {
      auth.accounts = [{ ...CLOSED, profileStatus: "ACTIVE" }];
      return dataResponse({ userId: "user-a", profileStatus: "ACTIVE" });
    });
    const { user, router } = await renderApp("/account/reopen");
    await screen.findByText("このアカウントは退会済みです。");
    expect(screen.getByRole("heading", { name: "引き継ぐもの" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "登録し直すもの" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "再開する" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings"));
  });

  it("利用中の本人が開いたら、設定の画面へ移す", async () => {
    mockAuth({ accounts: [{ ...CLOSED, profileStatus: "ACTIVE" }] });
    mockApi("QUERY", "/users/:id", () => problemResponse(404, "RESOURCE_NOT_FOUND"));
    const { router } = await renderApp("/account/reopen");
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings"));
  });

  it("再開の失敗を示し、別のアカウントの選択とログアウトもできる", async () => {
    mockAuth({ accounts: [CLOSED] });
    mockApi("POST", "/me/reopening", () => problemResponse(500, "INTERNAL_ERROR"));
    const loads = recordPageLoads();
    const { user } = await renderApp("/account/reopen");
    await user.click(await screen.findByRole("button", { name: "再開する" }));
    expect((await screen.findByRole("alert")).textContent).toContain("処理に失敗しました");
    expect(screen.getByRole("link", { name: "別のアカウントを選ぶ" }).getAttribute("href")).toBe(
      "/account/select",
    );
    await user.click(screen.getByRole("button", { name: "ログアウト" }));
    await waitFor(() => expect(loads).toEqual(["/"]));
  });
});
