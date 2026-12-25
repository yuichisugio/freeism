import type { Context } from "hono";

import type { AuditContext } from "../usecases/ports/log-writer";
import type { V1Env } from "./api-env";

/**
 * 監査を記録する要求の、実行環境と通信IDを返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#監査ログ
 */
export function auditContextOf<E extends V1Env>(c: Context<E>): Required<AuditContext> {
  return { environment: c.env.APP_ENV, requestId: c.var.requestId };
}
