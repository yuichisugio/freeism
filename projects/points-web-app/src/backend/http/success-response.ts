import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

import type { RequestIdEnv } from "./api-env";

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
