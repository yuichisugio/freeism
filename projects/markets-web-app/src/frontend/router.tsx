import type { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";

import { REOPEN_PATH } from "./components/layout/app-frame.tsx";
import { UnexpectedErrorScreen } from "./components/layout/error-screens.tsx";
import type { ScreenSettings } from "./components/layout/navigation.ts";
import { Loading } from "./components/query-result.tsx";
import { createQueryClient } from "./query/query-client.ts";
import { routeTree } from "./routeTree.gen";
import { parseSearch, stringifySearch } from "./search-params.ts";

/** すべての経路から使える値。 */
export interface RouterContext {
  queryClient: QueryClient;
}

export function getRouter() {
  const queryClient = createQueryClient(() => {
    void router.navigate({ href: REOPEN_PATH, ignoreBlocker: true });
  });
  const router = createRouter({
    routeTree,
    context: { queryClient },
    parseSearch,
    stringifySearch,
    scrollRestoration: true,
    defaultPendingComponent: Loading,
    defaultErrorComponent: UnexpectedErrorScreen,
  });
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
  interface StaticDataRouteOption extends ScreenSettings {}
}
