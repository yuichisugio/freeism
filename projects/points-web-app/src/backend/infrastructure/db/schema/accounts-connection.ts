import { sql } from "drizzle-orm";
import { check, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

import {
  ACCOUNTS_CLIENT_ID_MAX_LENGTH,
  ACCOUNTS_CONNECTION_DISPLAY_NAME_MAX_LENGTH,
  ACCOUNTS_CONNECTION_STATUSES,
} from "../../../domain/accounts-connections/accounts-connection";
import type { AccountsPublicJwk } from "../../../usecases/ports/accounts-gateway";
import { isOneOf } from "../columns/column-checks";

/**
 * 接続先のAccountsサービス。
 * `account.provider_id`は`accounts-{id}`とし、取り下げでは同じbatchでその`account`行を削除する。
 * `origin`はURL Standardで直列化した値とし、取り下げていない接続先の中で一意にする。
 * 秘密鍵の暗号文は、取り下げた接続先では両方`NULL`、それ以外では両方必須とする。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#接続先accountsの管理
 */
export const accountsConnection = sqliteTable(
  "accounts_connection",
  {
    id: text("id").primaryKey(),
    origin: text("origin").notNull(),
    displayName: text("display_name").notNull(),
    clientId: text("client_id"),
    status: text("status", { enum: ACCOUNTS_CONNECTION_STATUSES })
      .notNull()
      .default("PENDING_CLIENT_REGISTRATION"),
    signingPublicJwk: text("signing_public_jwk", { mode: "json" })
      .$type<AccountsPublicJwk>()
      .notNull(),
    signingPrivateKeyCiphertext: text("signing_private_key_ciphertext"),
    dpopPublicJwk: text("dpop_public_jwk", { mode: "json" }).$type<AccountsPublicJwk>().notNull(),
    dpopPrivateKeyCiphertext: text("dpop_private_key_ciphertext"),
    version: integer("version").notNull().default(1),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("accounts_connection_open_origin_uidx")
      .on(table.origin)
      .where(sql`${table.status} <> 'WITHDRAWN'`),
    check("accounts_connection_status_check", isOneOf(table.status, ACCOUNTS_CONNECTION_STATUSES)),
    check(
      "accounts_connection_display_name_check",
      sql`length(${table.displayName}) BETWEEN 1 AND ${sql.raw(String(ACCOUNTS_CONNECTION_DISPLAY_NAME_MAX_LENGTH))}`,
    ),
    // 登録待ちはClient IDを持たず、利用可能は必ず持つ。
    // 取り下げた接続先は、取り下げる前の状態のまま残す。
    check(
      "accounts_connection_client_id_check",
      sql`(${table.clientId} IS NULL OR length(${table.clientId}) BETWEEN 1 AND ${sql.raw(String(ACCOUNTS_CLIENT_ID_MAX_LENGTH))}) AND (${table.status} <> 'ACTIVE' OR ${table.clientId} IS NOT NULL) AND (${table.status} <> 'PENDING_CLIENT_REGISTRATION' OR ${table.clientId} IS NULL)`,
    ),
    check(
      "accounts_connection_signing_private_key_check",
      sql`(${table.status} = 'WITHDRAWN') = (${table.signingPrivateKeyCiphertext} IS NULL)`,
    ),
    check(
      "accounts_connection_dpop_private_key_check",
      sql`(${table.status} = 'WITHDRAWN') = (${table.dpopPrivateKeyCiphertext} IS NULL)`,
    ),
    check(
      "accounts_connection_signing_public_jwk_check",
      sql`json_valid(${table.signingPublicJwk})`,
    ),
    check("accounts_connection_dpop_public_jwk_check", sql`json_valid(${table.dpopPublicJwk})`),
  ],
);
