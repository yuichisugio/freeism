import * as v from "valibot";

import { OAUTH_CLIENT_STATUSES } from "../schemas/oauth-client";
import { pageBodySchema, successBodySchema } from "./success-body";

/**
 * OAuthクライアントの管理者の1人。
 * 管理者と`appAdmin`へ返すため、非公開の人物も名前とユーザーIDを示す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#oauthクライアント管理のapi
 */
const oauthClientAdminSchema = v.object({
  userId: v.string(),
  name: v.string(),
  addedAt: v.string(),
});

/**
 * OAuthクライアントの管理者の1人の型。
 */
export type OAuthClientAdmin = v.InferOutput<typeof oauthClientAdminSchema>;

/**
 * OAuthクライアントの管理者の追加の成功の本文。
 */
export const oauthClientAdminBodySchema = v.pipe(
  successBodySchema(oauthClientAdminSchema),
  v.metadata({ ref: "OAuthClientAdminBody" }),
);

/**
 * 一覧・登録・更新で共通の、OAuthクライアントの表示。
 * `jwks`は公開鍵だけを持つ。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#oauthクライアント管理のapi
 */
const oauthClientSchema = v.object({
  clientId: v.string(),
  name: v.string(),
  uri: v.nullable(v.string()),
  description: v.nullable(v.string()),
  redirectUris: v.array(v.string()),
  jwks: v.object({ keys: v.array(v.record(v.string(), v.unknown())) }),
  status: v.picklist(OAUTH_CLIENT_STATUSES),
  createdAt: v.string(),
  updatedAt: v.string(),
  admins: v.array(oauthClientAdminSchema),
});

/**
 * OAuthクライアントの表示の型。
 */
export type OAuthClient = v.InferOutput<typeof oauthClientSchema>;

/**
 * 本人が管理するOAuthクライアントの一覧の成功の本文。
 */
export const oauthClientsBodySchema = v.pipe(
  pageBodySchema(oauthClientSchema),
  v.metadata({ ref: "OAuthClientsBody" }),
);

/**
 * OAuthクライアントの登録・更新の成功の本文。
 */
export const oauthClientBodySchema = v.pipe(
  successBodySchema(oauthClientSchema),
  v.metadata({ ref: "OAuthClientBody" }),
);
