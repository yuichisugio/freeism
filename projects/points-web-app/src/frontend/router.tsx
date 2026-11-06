import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRouter, parseSearchWith } from "@tanstack/react-router";

import { createQueryClient } from "./query/query-client";
import { routeTree } from "./routeTree.gen";
import { stringifySearch } from "./search-params";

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
 * クエリは、OAuth Providerがログイン画面・同意画面へ付けた署名付きのクエリを、Routerの`searchStr`・`href`でも元と同じ文字列に保つ読み書きにする。
 * 読むときは、標準の`parseSearchWith`に値を変えない関数を渡し、JSONとして読まない。
 * @see https://tanstack.com/router/latest/docs/integrations/query
 * @see https://tanstack.com/router/latest/docs/framework/react/guide/custom-search-param-serialization
 * @see ./search-params.ts
 * @see ./search-params.test.ts
 */
export function getRouter() {
  // 退会済みの本人の失敗は、どの画面で起きても再開の画面へ案内する。
  const queryClient = createQueryClient({
    onAccountClosed: () => void router.navigate({ to: "/account/reopen", replace: true }),
  });
  const router = createRouter({
    routeTree,
    context: { queryClient },
    parseSearch: parseSearchWith((value) => value),
    stringifySearch,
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
