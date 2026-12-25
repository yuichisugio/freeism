import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

import type { RequestIdEnv } from "./api-env";

/**
 * 成功の本文を組み立てるのに使う、経路のContextの項目。
 * 環境型によらず受け取れるよう、通信IDと`c.json()`だけを求める。
 * `TData`を指定して呼べるよう、Contextの環境型を型引数にしない。
 */
type ResponseContext = Pick<Context<RequestIdEnv>, "json" | "var">;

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
 * 応答の定義を`shared/contracts`に持つ操作は、`TData`にその型を指定して、ユースケースの出力を照らす。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#成功時の応答
 */
export function successResponse<TData>(c: ResponseContext, data: TData, status = 200) {
  return c.json({ data, meta: { requestId: c.var.requestId } }, status as ContentfulStatusCode);
}

/**
 * 一覧の1ページ、または一覧を含む単一の対象を、成功の本文`{ data, meta }`で返す。
 * `meta`には通信IDに加えて、現在のページ・1ページの件数・前後のページの有無を入れる。
 * 2ページ目以降は、前のページがあるものとする。
 * 通知の未読件数のような一覧ごとの補足は、`extraMeta`で`meta`へ加える。
 * 応答の定義を`shared/contracts`に持つ操作は、`TData`にその型を指定して、ユースケースの出力を照らす。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#成功時の応答
 */
export function pageResponse<TData, TMeta extends object = object>(
  c: ResponseContext,
  data: TData,
  { page, pageSize, hasNext }: PageInfo,
  extraMeta?: TMeta,
) {
  return c.json({
    data,
    meta: {
      requestId: c.var.requestId,
      page,
      pageSize,
      hasPrevious: page > 1,
      hasNext,
      ...extraMeta,
    },
  });
}
