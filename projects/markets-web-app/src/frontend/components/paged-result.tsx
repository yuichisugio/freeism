import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";

import type { PageResponse } from "../../shared/contracts/responses.ts";
import { PageNavigation } from "./page-navigation.tsx";
import { EmptyMessage, QueryResult } from "./query-result.tsx";

/**
 * ページに分けた一覧。取得の状態・0件・ページ送りを合わせて表示する。
 * `onPageChange`には、1ページ目を`undefined`で渡し、URLから省けるようにする。
 * @example
 * <PagedResult emptyMessage={messages.empty} query={query} onPageChange={(page) =>
 *   void navigate({ search: { page }, resetScroll: false })}>
 *   {(items) => <List items={items} />}
 * </PagedResult>
 */
export function PagedResult<Item>({
  query,
  emptyMessage,
  onPageChange,
  children,
}: {
  query: UseQueryResult<PageResponse<Item>, Error>;
  emptyMessage: string;
  onPageChange: (page: number | undefined) => void;
  children: (items: Item[]) => ReactNode;
}) {
  return (
    <QueryResult query={query}>
      {({ data, meta }) => (
        <>
          {data.length > 0 ? children(data) : <EmptyMessage>{emptyMessage}</EmptyMessage>}
          <PageNavigation
            meta={meta}
            onChange={(page) => onPageChange(page === 1 ? undefined : page)}
          />
        </>
      )}
    </QueryResult>
  );
}
