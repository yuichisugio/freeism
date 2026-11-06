import { Button, Spinner } from "@heroui/react";
import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { useMessages } from "../i18n/messages";
import { ProblemMessage } from "./problem-message";

/**
 * 取得の状態に応じて、読み込み中・取得の失敗・0件・取得した内容を描き分ける。
 * 取得の失敗は0件と区別し、失敗の内容と再読み込みの操作を表示する。
 * 取得済みの内容があれば、取得し直しが失敗しても内容を残し、上に失敗の内容を添える。
 * 1件の対象の取得のように0件の状態がなければ、`isEmpty`と`empty`を省く。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#画面画面遷移取得データ
 * @see ./load-state.test.tsx
 */
export function LoadState<TData>({
  query,
  isEmpty,
  empty,
  children,
}: Readonly<{
  query: UseQueryResult<TData>;
  isEmpty?: (data: TData) => boolean;
  empty?: ReactNode;
  children: (data: TData) => ReactNode;
}>) {
  const messages = useMessages();
  const failure = query.isError ? (
    <div className="flex flex-col items-start gap-2">
      <ProblemMessage error={query.error} />
      <Button variant="secondary" onPress={() => void query.refetch()}>
        {messages.loadState.reload}
      </Button>
    </div>
  ) : null;
  if (query.data !== undefined) {
    return (
      <>
        {failure}
        {isEmpty?.(query.data) ? empty : children(query.data)}
      </>
    );
  }
  return failure ?? <Spinner aria-label={messages.loadState.loading} />;
}
