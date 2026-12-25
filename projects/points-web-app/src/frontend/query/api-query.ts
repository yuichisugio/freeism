import { type DefaultError, queryOptions } from "@tanstack/react-query";

import { type ApiAccess, requestApi } from "../api/api-client";

/**
 * Points独自APIの取得結果の`queryKey`の先頭。
 * 確定の後は、この先頭の取得結果をまとめて古いものとし、表示中の画面を取得し直す。
 */
export const API_QUERY_KEY_ROOT = ["api"] as const;

/**
 * Points独自APIの`QUERY`の取得を、TanStack Queryの取得の設定にする。
 * `queryKey`は`["api", 認証の扱い, 経路, 本文]`とし、取得結果を変える経路と条件をすべて含める。
 * 同じ経路の公開の取得と本人用の取得は、返す範囲が違うため別の取得結果として扱う。
 * `queryFn`が受け取る中止の合図を`fetch()`へ渡し、不要になった取得を中止する。
 * `keepPreviousPage`を指定すると、同じ経路で本文（ページ・絞り込み）だけを変えた取得の間は、前の取得結果を表示し続ける。
 * 経路が変わった場合（別の対象へ移った場合）は、前の対象の内容を出さない。
 * @see https://tanstack.com/query/latest/docs/framework/react/guides/paginated-queries
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#画面画面遷移取得データ
 * @see ./api-query.test.tsx
 */
export function apiQueryOptions<TBody>({
  path,
  body = {},
  access,
  keepPreviousPage = false,
}: {
  path: string;
  body?: unknown;
  access: ApiAccess;
  keepPreviousPage?: boolean;
}) {
  const queryKey = [...API_QUERY_KEY_ROOT, access, path, body] as const;
  return queryOptions<TBody, DefaultError, TBody, typeof queryKey>({
    queryKey,
    queryFn: ({ signal }) => requestApi<TBody>(path, { body, access, signal }),
    placeholderData: keepPreviousPage
      ? (previousData, previousQuery) =>
          previousQuery?.queryKey[2] === path ? previousData : undefined
      : undefined,
  });
}
