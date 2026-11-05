import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

import { IDEMPOTENCY_OPERATIONS } from "../../../domain/idempotency/idempotency-result";
import { isBooleanInteger } from "../columns/column-checks";
import { user } from "./auth";

/**
 * 再送に返す確定結果。
 * 業務変更と同じbatchで保存し、期限切れの行は日次Cronで消す。
 * `input_pending`は、CSVの残りの行など、要求本文にだけある未確定の件が残る間は1とする。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */
export const idempotencyResult = sqliteTable(
  "idempotency_result",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").references(() => user.id),
    clientId: text("client_id"),
    operation: text("operation", { enum: IDEMPOTENCY_OPERATIONS }).notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    resultStatus: integer("result_status").notNull(),
    resultId: text("result_id"),
    resultBody: text("result_body", { mode: "json" }).notNull(),
    createdAt: integer("created_at").notNull(),
    expiresAt: integer("expires_at"),
    followUpPending: integer("follow_up_pending", { mode: "boolean" }).notNull(),
    inputPending: integer("input_pending", { mode: "boolean" }).notNull().default(false),
  },
  (table) => [
    uniqueIndex("idempotency_result_user_operation_key_uidx")
      .on(table.userId, table.operation, table.idempotencyKey)
      .where(sql`${table.userId} IS NOT NULL`),
    uniqueIndex("idempotency_result_client_operation_key_uidx")
      .on(table.clientId, table.operation, table.idempotencyKey)
      .where(sql`${table.clientId} IS NOT NULL`),
    index("idempotency_result_expires_at_idx").on(table.expiresAt),
    check(
      "idempotency_result_owner_check",
      sql`(${table.userId} IS NULL) <> (${table.clientId} IS NULL)`,
    ),
    check(
      "idempotency_result_operation_check",
      sql`${table.operation} IN (${sql.raw(IDEMPOTENCY_OPERATIONS.map((operation) => `'${operation}'`).join(", "))})`,
    ),
    check(
      "idempotency_result_idempotency_key_check",
      sql`length(${table.idempotencyKey}) BETWEEN 1 AND 255`,
    ),
    check(
      "idempotency_result_request_hash_check",
      sql`length(${table.requestHash}) = 64 AND ${table.requestHash} NOT GLOB '*[^0-9a-f]*'`,
    ),
    check("idempotency_result_result_status_check", sql`${table.resultStatus} BETWEEN 100 AND 599`),
    check("idempotency_result_result_body_check", sql`json_valid(${table.resultBody})`),
    check("idempotency_result_follow_up_pending_check", sql`${table.followUpPending} IN (0, 1)`),
    check("idempotency_result_input_pending_check", isBooleanInteger(table.inputPending)),
    // 続きと要求本文の残りがどちらもない完了した結果だけが、有効期限を持つ。
    check(
      "idempotency_result_expires_at_check",
      sql`(${table.followUpPending} = 0 AND ${table.inputPending} = 0) = (${table.expiresAt} IS NOT NULL)`,
    ),
  ],
);
