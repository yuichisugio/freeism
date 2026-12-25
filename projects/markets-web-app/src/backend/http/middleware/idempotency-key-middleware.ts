import { createMiddleware } from "hono/factory";

import type { AppEnv } from "../app-env.ts";
import { documentProblems, withDocumentation } from "../openapi.ts";
import { ApiError } from "../problem-details.ts";

/**
 * `Idempotency-Key`のない要求を拒否し、値を`c.var.idempotencyKey`へ入れる。
 * 認証と入力の検証の後に掛ける。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */
export const requireIdempotencyKey = withDocumentation(
  createMiddleware<AppEnv & { Variables: { idempotencyKey: string } }>(async (c, next) => {
    const idempotencyKey = c.req.header("Idempotency-Key");
    if (!idempotencyKey) throw new ApiError("IDEMPOTENCY_KEY_REQUIRED");
    c.set("idempotencyKey", idempotencyKey);
    await next();
  }),
  {
    parameters: [
      {
        in: "header",
        name: "Idempotency-Key",
        required: true,
        description:
          "Unique key for the operation. Resending the same request with the same key within 24 hours returns the first result.",
        schema: { type: "string" },
      },
    ],
    responses: documentProblems("IDEMPOTENCY_KEY_REQUIRED", "IDEMPOTENCY_KEY_REUSED"),
  },
);
