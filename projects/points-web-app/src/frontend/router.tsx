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
 * @see https://tanstack.com/router/latest/docs/integrations/query
 */
export function getRouter() {
  const queryClient = createQueryClient();
  return createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    Wrap: ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
