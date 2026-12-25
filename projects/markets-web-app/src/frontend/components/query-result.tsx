import { Spinner } from "@heroui/react";
import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { useMessages } from "../i18n/language.ts";
import { commonMessages } from "../i18n/messages/common-messages.ts";
import { LoadFailure } from "./failure-notice.tsx";

/** 読み込み中の表示。 */
export function Loading() {
  const messages = useMessages(commonMessages);
  return (
    <output className="grid place-items-center py-9">
      <Spinner aria-label={messages.loading} />
    </output>
  );
}

/** 0件の表示。次の操作があれば、文の後に置く。 */
export function EmptyMessage({ children }: { children: ReactNode }) {
  return (
    <div className="text-muted bg-surface-secondary grid justify-items-center gap-3 rounded-3xl px-4 py-9 text-center">
      {children}
    </div>
  );
}

/**
 * 取得の状態に合わせて、読み込み中・失敗・取得した内容を切り替える。
 * 取り直しに失敗したときは、前に取得した内容を残して失敗を示す。
 * @example <QueryResult query={query}>{(data) => <List items={data} />}</QueryResult>
 */
export function QueryResult<Data>({
  query,
  children,
}: {
  query: UseQueryResult<Data, Error>;
  children: (data: Data) => ReactNode;
}) {
  if (query.isPending) return <Loading />;
  return (
    <>
      {query.error && (
        <LoadFailure
          error={query.error}
          isReloading={query.isFetching}
          onReload={() => void query.refetch()}
        />
      )}
      {query.data !== undefined && children(query.data)}
    </>
  );
}
