import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";

import { ApiError } from "../api/api-client";

/**
 * 取得結果を新しいものとして扱う時間（30秒）。
 * 画面の切替や再表示のたびに取得し直さず、無料枠のWorkersの回数とD1の読み出しを抑える。
 */
const QUERY_STALE_TIME_MS = 30_000;

/**
 * 失敗した取得を再試行する最大の回数。
 */
const QUERY_RETRY_LIMIT = 2;

/**
 * 失敗した取得を、再試行するか決める。
 * 要求の内容や権限による失敗（4xx）と回数の制限（429）は、同じ要求を送り直しても変わらないため再試行しない。
 * 通信の失敗とサーバーの一時的な失敗（5xx）だけを、2回まで再試行する。
 */
function shouldRetryQuery(failureCount: number, error: Error): boolean {
  return failureCount < QUERY_RETRY_LIMIT && !(error instanceof ApiError && error.status < 500);
}

/**
 * 退会済みの本人の失敗（`403 ACCOUNT_CLOSED`）か。
 */
function isAccountClosed(error: Error): boolean {
  return error instanceof ApiError && error.code === "ACCOUNT_CLOSED";
}

/**
 * 画面の取得データを管理するQueryClientを作る。
 * 取得は一時的な失敗だけを再試行し、更新・確定は本人の再試行の操作で送るため自動で再試行しない。
 * 取得・更新が`403 ACCOUNT_CLOSED`で失敗したら、`onAccountClosed`で再開の画面へ案内する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#画面画面遷移取得データ
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#退会ボタン
 * @see ./query-client.test.ts
 */
export function createQueryClient({
  onAccountClosed = () => {},
}: { onAccountClosed?: () => void } = {}): QueryClient {
  const onError = (error: Error) => {
    if (isAccountClosed(error)) onAccountClosed();
  };
  return new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      queries: { staleTime: QUERY_STALE_TIME_MS, retry: shouldRetryQuery },
      mutations: { retry: false },
    },
  });
}
