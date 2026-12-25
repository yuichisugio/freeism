import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";

import { ApiError, ConnectionError } from "../api/api-client.ts";

/** 取得した結果を、新しいものとして扱う長さ。 */
const STALE_TIME_MILLISECONDS = 30_000;

const MAX_QUERY_RETRIES = 2;

/**
 * 画面が取得したデータの保存先を作る。
 * `onAccountClosed`は、退会済みの本人の操作をAPIが拒否したときに呼ぶ。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#画面画面遷移取得データ
 */
export function createQueryClient(onAccountClosed: () => void): QueryClient {
  const onError = (error: Error) => {
    if (error instanceof ApiError && error.code === "ACCOUNT_CLOSED") onAccountClosed();
  };
  return new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      // オフラインでは、接続が戻るまで待たずに失敗を表示し、確定を後から自動で送らない。
      queries: {
        staleTime: STALE_TIME_MILLISECONDS,
        retry: shouldRetryQuery,
        networkMode: "always",
      },
      mutations: { retry: false, networkMode: "always" },
    },
  });
}

/** 取得を再試行するかを決める。4xxは、送り直しても結果が変わらないため対象にしない。 */
export function shouldRetryQuery(failureCount: number, error: Error): boolean {
  const isTemporary =
    error instanceof ConnectionError || (error instanceof ApiError && error.status >= 500);
  return isTemporary && failureCount < MAX_QUERY_RETRIES;
}
