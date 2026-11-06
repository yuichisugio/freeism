import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";

import { createQueryClient } from "./query/query-client";
import { routeTree } from "./routeTree.gen";

/**
 * 経路の`beforeLoad`・`loader`から使う、Routerの共通の値。
 */
export interface RouterContext {
  queryClient: QueryClient;
}

/**
 * 画面のRouterを作る。
 * TanStack Startが画面の起動時に呼び出す。
 * 取得データのQueryClientは、経路の読み込みからはRouterのcontext、画面からはProviderで同じものを使う。
 * 取得・更新が`403 ACCOUNT_CLOSED`で失敗したら、再開の画面`/account/reopen`へ移る。
 * @see https://tanstack.com/router/latest/docs/integrations/query
 */
export function getRouter() {
  // 退会済みの本人の失敗は、どの画面で起きても再開の画面へ案内する。
  const queryClient = createQueryClient({
    onAccountClosed: () => void router.navigate({ to: "/account/reopen", replace: true }),
  });
  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    Wrap: ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
