import type { Context } from "hono";
import type { RequestIdVariables } from "hono/request-id";

import type { DataResponse, PageResponse } from "../../shared/contracts/responses.ts";
import type { Page } from "../usecases/ports/page.ts";

/** 応答を作るのに使う項目。ミドルウェアが変数を足したコンテキストも受け取れる。 */
type ResponseContext = Pick<Context<{ Variables: RequestIdVariables }>, "var" | "body">;

/**
 * 1件か全件を返す成功の応答`{ data, meta }`を作る。
 * 型引数に`shared/contracts/`の型を渡し、ユースケースの出力をその型と照らす。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#成功時の応答
 */
export function successResponse<Data>(
  c: ResponseContext,
  data: Data,
  status: 200 | 201 | 202 = 200,
): Response {
  const body: DataResponse<Data> = { data, meta: { requestId: c.var.requestId } };
  return c.body(JSON.stringify(body), status, { "Content-Type": "application/json" });
}

/**
 * ページに分ける一覧の、成功の応答`{ data, meta }`を作る。
 * 型引数に`shared/contracts/`の1件の型を渡し、`meta`へ項目を加える場合はその型も渡す。
 */
export function pageResponse<Item, AdditionalMeta extends object = object>(
  c: ResponseContext,
  { items, page, pageSize, hasNext }: Page<Item>,
  ...[additionalMeta]: object extends AdditionalMeta ? [] : [AdditionalMeta]
): Response {
  const pageMeta = { requestId: c.var.requestId, page, pageSize, hasPrevious: page > 1, hasNext };
  const body: PageResponse<Item> = { data: items, meta: { ...pageMeta, ...additionalMeta } };
  return c.body(JSON.stringify(body), 200, { "Content-Type": "application/json" });
}
