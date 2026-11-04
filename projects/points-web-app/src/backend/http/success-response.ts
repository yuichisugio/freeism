import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

import type { RequestIdEnv } from "./api-env";

/**
 * 一覧の1ページの位置と、次のページの有無。
 * `page`は1から始める。
 */
export interface PageInfo {
  page: number;
  pageSize: number;
  hasNext: boolean;
}

/**
 * 成功の本文`{ data, meta }`を返す。
 * `meta.requestId`には今回の通信IDを入れる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#成功時の応答
 */
export function successResponse<E extends RequestIdEnv, TData>(
  c: Context<E>,
  data: TData,
  status = 200,
) {
  return c.json({ data, meta: { requestId: c.var.requestId } }, status as ContentfulStatusCode);
}

/**
 * 一覧の1ページを、成功の本文`{ data, meta }`で返す。
 * `meta`には通信IDに加えて、現在のページ・1ページの件数・前後のページの有無を入れる。
 * 2ページ目以降は、前のページがあるものとする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#成功時の応答
 */
export function pageResponse<E extends RequestIdEnv, TItem>(
  c: Context<E>,
  items: readonly TItem[],
  { page, pageSize, hasNext }: PageInfo,
) {
  return c.json({
    data: items,
    meta: { requestId: c.var.requestId, page, pageSize, hasPrevious: page > 1, hasNext },
  });
}
