import { createMiddleware } from "hono/factory";

import { documentMiddleware } from "../openapi";
import { ProblemError } from "../problem-details";

/**
 * 保存できる`Idempotency-Key`の最大文字数。
 */
const IDEMPOTENCY_KEY_MAX_LENGTH = 255;

/**
 * 再送で結果が増える操作に`Idempotency-Key`を要求し、`c.var.idempotencyKey`へ渡す。
 * 欠落は`400 IDEMPOTENCY_KEY_REQUIRED`、256文字以上は`400 MALFORMED_REQUEST`とし、業務処理を実行しない。
 * OpenAPIには、同じ条件の必須のヘッダーとして出す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 * @see ./json-request.worker.test.ts
 * @see ../openapi.test.ts
 */
export const requireIdempotencyKey = documentMiddleware(
  createMiddleware<{
    Variables: { idempotencyKey: string };
  }>(async function requireIdempotencyKey(c, next) {
    const idempotencyKey = c.req.header("idempotency-key");
    if (!idempotencyKey) throw new ProblemError("IDEMPOTENCY_KEY_REQUIRED");
    if (idempotencyKey.length > IDEMPOTENCY_KEY_MAX_LENGTH) {
      throw new ProblemError("MALFORMED_REQUEST");
    }
    c.set("idempotencyKey", idempotencyKey);
    await next();
  }),
  {
    parameters: [
      {
        in: "header",
        name: "Idempotency-Key",
        required: true,
        description: "Key that makes a resent request return the result of the first request.",
        schema: { type: "string", minLength: 1, maxLength: IDEMPOTENCY_KEY_MAX_LENGTH },
      },
    ],
  },
);
