import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { expect, vi } from "vite-plus/test";

import { authClient } from "../../auth/auth-client.ts";
import { AppProviders } from "../../components/app-providers.tsx";
import type { ScreenSettings } from "../../components/layout/navigation.ts";
import { getRouter, type RouterContext } from "../../router.tsx";

/**
 * 実際の経路の一覧で、URLの画面を描画する。
 * 先に、`mockAuth()`で本人、`mockApi()`で画面が呼ぶAPIを用意する。
 * @example
 * mockAuth({ accounts: [{ userId: "user-a", name: "青葉" }] });
 * mockApi("QUERY", "/me/notifications", () => pageResponse([], { unreadCount: 0 }));
 * const { user } = await renderApp("/notifications");
 */
export async function renderApp(url: string) {
  resetSession();
  const router = getRouter();
  router.update({
    ...router.options,
    history: createMemoryHistory({ initialEntries: [url] }),
  } as Parameters<typeof router.update>[0]);
  render(<RouterProvider router={router} />, { container: document });
  await waitFor(() => expect(document.querySelector("main")).not.toBeNull());
  return { user: userEvent.setup(), router };
}

/**
 * 部品だけを、全画面と同じProviderの中に描画する。
 * `/other`は、画面の移動を試すための空の画面である。
 */
export async function renderComponent(component: ReactNode, staticData: ScreenSettings = {}) {
  resetSession();
  const rootRoute = createRootRouteWithContext<RouterContext>()({ shellComponent: AppProviders });
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/",
        staticData,
        component: () => component,
      }),
      createRoute({ getParentRoute: () => rootRoute, path: "/other", component: () => "別の画面" }),
    ]),
    context: getRouter().options.context,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  // 型は実際の経路の一覧で登録しているため、部品用の経路の一覧を合わせる。
  render(<RouterProvider router={router as never} />);
  return { user: userEvent.setup(), router };
}

/** 画面全体を読み込み直す移動を止めて、移動先のURLを順に記録する。 */
export function recordPageLoads(): string[] {
  const loads: string[] = [];
  const record = (url: string | URL) => void loads.push(String(url));
  vi.spyOn(location, "replace").mockImplementation(record);
  vi.spyOn(location, "href", "set").mockImplementation(record);
  return loads;
}

/**
 * Better Authのクライアントは、前のテストのセッションを持ち続けるため、読み込み前に戻す。
 * 購読がなくなると、約1秒後に`window`を使う後片付けが動き、テスト環境が先に消えていると例外になる。
 * そのため、テストのファイルが終わるまで購読を続ける。
 */
function resetSession() {
  const { session } = authClient.$store.atoms;
  session!.set({ ...session!.get(), data: null, error: null, isPending: true });
  authClient.$store.notify("$sessionSignal");
  session!.listen(() => {});
}
