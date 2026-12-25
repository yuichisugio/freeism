import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { user } from "./auth.ts";

/**
 * `Idempotency-Key`を必須とする更新操作の、成功した結果。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#idempotency_result
 */
export const idempotencyResult = sqliteTable(
  "idempotency_result",
  {
    actorUserId: text("actor_user_id")
      .notNull()
      .references(() => user.id),
    operation: text("operation").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    payloadHash: text("payload_hash").notNull(),
    responseStatus: integer("response_status").notNull(),
    responseBody: text("response_body").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    primaryKey({
      name: "idempotency_result_pk",
      columns: [table.actorUserId, table.operation, table.idempotencyKey],
    }),
    index("idempotency_result_created_at_idx").on(table.createdAt),
  ],
);
