import type { OAUTH_CLIENT_STATUSES } from "../../../shared/schemas/oauth-client";

export {
  isAllowedRedirectUri,
  jwksSchema,
  OAUTH_CLIENT_LIMIT_PER_USER,
  OAUTH_CLIENT_STATUSES,
} from "../../../shared/schemas/oauth-client";

/**
 * OAuthクライアントの管理者を表す、Organizationの`member.role`。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
export const OAUTH_CLIENT_ADMIN_ROLE = "oauthClientAdmin" as const;

export type OAuthClientStatus = (typeof OAUTH_CLIENT_STATUSES)[number];

/**
 * クライアントの公開鍵のインラインJWKS。
 */
export interface OAuthClientJwks {
  keys: Record<string, unknown>[];
}

/**
 * 登録で指定するアプリ情報と接続情報。
 * 紹介URLと説明文は、未入力なら`null`とする。
 */
export interface OAuthClientSettings {
  name: string;
  uri: string | null;
  description: string | null;
  redirectUris: string[];
  jwks: OAuthClientJwks;
}

/**
 * 更新で指定する項目。
 * 送った項目だけを持ち、公開鍵は持たない。
 * 説明文の`null`は削除とする。
 */
export type OAuthClientPatch = Partial<
  Pick<OAuthClientSettings, "name" | "description" | "redirectUris"> & {
    uri: string;
    status: OAuthClientStatus;
  }
>;

/**
 * Pointsに登録されたOAuthクライアント。
 * `organizationId`は、管理者の所属を表すOrganization（標準の`referenceId`）とする。
 * 日時はUnixミリ秒とする。
 */
export interface OAuthClient extends OAuthClientSettings {
  clientId: string;
  organizationId: string;
  status: OAuthClientStatus;
  createdAt: number;
  updatedAt: number;
}

// --------------------------------------------------

/**
 * Better Authの標準の登録・更新へ渡す`application_type`を、リダイレクトURLから求める。
 * ローカル開発用のHTTPのURLを含めば`native`、それ以外は`web`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 */
export function applicationTypeOf(redirectUris: readonly string[]): "web" | "native" {
  return redirectUris.some((uri) => URL.parse(uri)?.protocol === "http:") ? "native" : "web";
}

/**
 * 登録の設定を、Better Authの標準のクライアント情報の項目にする。
 * クライアントは`private_key_jwt`で認証し、resourceによらずDPoPの鍵に結び付くTokenだけを受け取る。
 * 紹介URLは、未入力なら項目を省く。
 * 説明文は標準の列が無いため、`metadata.description`に入れる。
 * 標準の登録へ渡す本文と、JSONエクスポートの`oauthClients`の要素に使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 */
export function toStandardClientFields({
  name,
  uri,
  description,
  redirectUris,
  jwks,
}: OAuthClientSettings) {
  return {
    client_name: name,
    ...(uri === null ? {} : { client_uri: uri }),
    redirect_uris: redirectUris,
    application_type: applicationTypeOf(redirectUris),
    token_endpoint_auth_method: "private_key_jwt" as const,
    jwks,
    dpop_bound_access_tokens: true,
    metadata: { description },
  };
}
