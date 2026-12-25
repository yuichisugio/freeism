import { queryOptions } from "@tanstack/react-query";

import type { DataResponse, PageResponse } from "../../shared/contracts/responses.ts";
import { sendApiRequest } from "../api/api-client.ts";

/** Markets独自APIのすべての取得に共通する、キーの先頭。 */
export const API_QUERY_KEY = "api";

/** 取得での認証の扱い。公開の取得は`public`、本人用の取得は`session`とする。 */
export type Access = "public" | "session";

/**
 * 1件か全件の取得。`useQuery()`の`data`には、応答の`data`が入る。
 * `path`は`/api/v1`より後ろで書き、結果を変える条件はすべて`body`へ入れる。
 * @example useQuery(dataQuery<PointsConnection[]>("session", "/me/points-connections"))
 */
export function dataQuery<Data>(access: Access, path: string, body: object = {}) {
  return queryOptions({
    queryKey: [API_QUERY_KEY, access, path, body],
    queryFn: ({ signal }) =>
      sendApiRequest<DataResponse<Data>>({ method: "QUERY", path, body, signal }),
    select: ({ data }: DataResponse<Data>) => data,
  });
}

/**
 * ページに分ける一覧の取得。`useQuery()`の`data`には、`data`と`meta`が入る。
 * 同じ対象のページ送りと絞り込みの間は、前の内容を表示し続ける。
 * @example useQuery(pageQuery<AuctionSummary>("public", "/auctions", { page: 2 }))
 */
export function pageQuery<Item, AdditionalMeta extends object = object>(
  access: Access,
  path: string,
  body: object = {},
) {
  return queryOptions<PageResponse<Item, AdditionalMeta>>({
    queryKey: [API_QUERY_KEY, access, path, body],
    queryFn: ({ signal }) => sendApiRequest({ method: "QUERY", path, body, signal }),
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[1] === access && previousQuery.queryKey[2] === path
        ? previousData
        : undefined,
  });
}
