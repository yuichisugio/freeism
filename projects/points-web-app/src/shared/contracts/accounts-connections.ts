import * as v from "valibot";

import { pageBodySchema, successBodySchema } from "./success-body";

/**
 * 利用者が連携先として選ぶ、接続先Accountsの表示。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1accounts-connections
 */
const accountsConnectionSchema = v.object({
  id: v.string(),
  origin: v.string(),
  displayName: v.string(),
  status: v.picklist(["PENDING_CLIENT_REGISTRATION", "ACTIVE", "WITHDRAWN"]),
  version: v.pipe(v.number(), v.integer()),
  createdAt: v.string(),
  updatedAt: v.string(),
});

/**
 * 接続先Accountsの表示の型。
 */
export type AccountsConnection = v.InferOutput<typeof accountsConnectionSchema>;

/**
 * 全体管理者に返す接続先。
 * Client IDと、Accountsへ登録する情報を加える。
 * Client IDは登録待ちでは`null`、登録用の情報は取り下げた接続先では`null`とする。
 * `jwks`は、署名用の公開JWKだけを持つ。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1accounts-connections
 */
const adminAccountsConnectionSchema = v.object({
  ...accountsConnectionSchema.entries,
  clientId: v.nullable(v.string()),
  registration: v.nullable(
    v.object({
      applicationName: v.string(),
      applicationUrl: v.string(),
      redirectUri: v.string(),
      jwks: v.object({
        keys: v.array(
          v.object({
            kty: v.literal("OKP"),
            crv: v.literal("Ed25519"),
            x: v.string(),
            kid: v.string(),
            alg: v.literal("EdDSA"),
            use: v.literal("sig"),
          }),
        ),
      }),
    }),
  ),
});

/**
 * 全体管理者に返す接続先の型。
 */
export type AdminAccountsConnection = v.InferOutput<typeof adminAccountsConnectionSchema>;

/**
 * 接続先Accountsの一覧の成功の本文。
 * 全体管理者には、Client IDと登録用の情報を加えた接続先を返す。
 */
export const accountsConnectionsBodySchema = v.pipe(
  pageBodySchema(v.union([adminAccountsConnectionSchema, accountsConnectionSchema])),
  v.metadata({ ref: "AccountsConnectionsBody" }),
);

/**
 * 接続先Accountsの作成・更新の成功の本文。
 */
export const adminAccountsConnectionBodySchema = v.pipe(
  successBodySchema(adminAccountsConnectionSchema),
  v.metadata({ ref: "AdminAccountsConnectionBody" }),
);
