import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import { createQueryClient } from "../query/query-client";
import { resetAuthSession } from "../test/support/auth-session";
import { spyDocumentReload } from "../test/support/document-reload";
import { mockSignedIn, server } from "../test/support/msw-server";
import { AppShell } from "./app-shell";
import { useUnsavedChanges } from "./unsaved-changes";

/**
 * 下書きの入力欄を持つ画面。
 * 入力があれば未保存として登録し、破棄では入力を初期状態の空に戻す。
 */
function DraftPage() {
  const [draft, setDraft] = useState("");
  useUnsavedChanges(draft !== "", () => setDraft(""));
  return (
    <>
      <h1>入力中の画面</h1>
      <input aria-label="下書き" value={draft} onChange={(event) => setDraft(event.target.value)} />
    </>
  );
}

/**
 * 下書きの入力欄がある画面と、移動先の画面を、共通の枠で描き、下書きを入力する。
 */
async function renderDirtyPage(user: ReturnType<typeof userEvent.setup>) {
  const rootRoute = createRootRoute({
    component: () => (
      <AppShell>
        <Outlet />
      </AppShell>
    ),
  });
  const routeTree = rootRoute.addChildren([
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/",
      component: DraftPage,
    }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/other",
      component: () => <h1>移動先の画面</h1>,
    }),
  ]);
  const queryClient = createQueryClient();
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  document.documentElement.lang = "ja";
  resetAuthSession();
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await user.type(await screen.findByRole("textbox", { name: "下書き" }), "書きかけ");
  return router;
}

/**
 * 未保存の入力があるときの、画面の移動・アカウントの切替・ログインの前の確認を確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#入力フォーム表示補助
 * @see ./unsaved-changes.tsx
 */
describe("未保存の入力の破棄の確認", () => {
  it("画面を移る前に確認し、戻ると移らず、破棄すると移る", async () => {
    const user = userEvent.setup();
    const router = await renderDirtyPage(user);

    act(() => router.history.push("/other"));
    await user.click(await screen.findByRole("button", { name: "戻る" }));
    expect(screen.getByRole("heading", { name: "入力中の画面" })).toBeTruthy();

    act(() => router.history.push("/other"));
    await user.click(await screen.findByRole("button", { name: "破棄して続ける" }));
    expect(await screen.findByRole("heading", { name: "移動先の画面" })).toBeTruthy();
  });

  it("アカウントを切り替える前に確認し、戻ると切り替えない", async () => {
    const user = userEvent.setup();
    const reload = spyDocumentReload();
    const setActive = vi.fn(() => HttpResponse.json({ session: {}, user: {} }));
    server.use(http.post("/api/auth/multi-session/set-active", setActive));
    const current = { id: "user_1", name: "山田" };
    mockSignedIn(current, [current, { id: "user_2", name: "佐藤" }]);
    await renderDirtyPage(user);

    const openMenu = async () => {
      await user.click(await screen.findByRole("button", { name: "アカウントのメニュー: 山田" }));
      await user.click(
        within(await screen.findByRole("menu")).getByRole("menuitemradio", { name: /佐藤/ }),
      );
    };
    await openMenu();
    await user.click(await screen.findByRole("button", { name: "戻る" }));
    expect(setActive).not.toHaveBeenCalled();

    await openMenu();
    await user.click(await screen.findByRole("button", { name: "破棄して続ける" }));
    await expect.poll(() => reload.mock.calls).toEqual([["/"]]);
    expect(setActive).toHaveBeenCalledOnce();
  });

  it("ログインのモーダルで、ログインを始めると入力を破棄することを案内する", async () => {
    const user = userEvent.setup();
    await renderDirtyPage(user);

    await user.click(await screen.findByRole("button", { name: "ログイン" }));

    expect((await screen.findByRole("dialog")).textContent).toContain(
      "保存していない入力と確認中の内容は破棄されます",
    );
  });

  it("ログインを始めると入力を初期状態に戻し、開始に失敗して画面に留まっても、次の移動では確認しない", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("/api/auth/sign-in/social", () =>
        HttpResponse.json({ code: "RATE_LIMITED", message: "Too many requests" }, { status: 429 }),
      ),
    );
    const router = await renderDirtyPage(user);

    await user.click(await screen.findByRole("button", { name: "ログイン" }));
    await user.click(await screen.findByRole("button", { name: "Googleで続ける" }));
    await screen.findByRole("alert");
    await user.click(screen.getByRole("button", { name: "閉じる" }));

    expect((screen.getByRole("textbox", { name: "下書き" }) as HTMLInputElement).value).toBe("");
    act(() => router.history.push("/other"));
    expect(await screen.findByRole("heading", { name: "移動先の画面" })).toBeTruthy();
  });
});
