import * as v from "valibot";

/**
 * OAuthクライアントの管理者を表す、Organizationの`member.role`。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
export const OAUTH_CLIENT_ADMIN_ROLE = "oauthClientAdmin" as const;

/**
 * 1人の利用者が管理者として所属できるOAuthクライアントの件数の上限。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
export const OAUTH_CLIENT_LIMIT_PER_USER = 5;

/**
 * OAuthクライアントの利用状態。
 * 標準の`disabled`が`true`のクライアントを`INACTIVE`とする。
 */
export const OAUTH_CLIENT_STATUSES = ["ACTIVE", "INACTIVE"] as const;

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
 * 1つのJWKSに入れられる公開鍵の件数の上限。
 */
const JWKS_KEY_LIMIT = 10;

/**
 * 公開鍵の`kid`の文字数の上限。
 */
const KEY_ID_MAX_LENGTH = 256;

/**
 * `private_key_jwt`の公開鍵の1件。
 * Ed25519の`OKP`の公開鍵で、1〜256文字の`kid`を持ち、既知の項目だけを持つ（秘密鍵の`d`を持たない）。
 * `x`は、32バイトをbase64urlにした43文字とする。
 */
const publicJwkSchema = v.strictObject({
  kty: v.literal("OKP"),
  crv: v.literal("Ed25519"),
  x: v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{43}$/)),
  kid: v.pipe(v.string(), v.nonEmpty(), v.maxLength(KEY_ID_MAX_LENGTH)),
  alg: v.optional(v.literal("EdDSA")),
  use: v.optional(v.literal("sig")),
});

/**
 * 公開鍵のインラインJWKS。
 * 1〜10件の公開鍵を持ち、件数の上限は要素を検証する前に検査する。
 * 項目の種類と`kid`の長さを縛るため、JWKS全体の大きさも数KBに収まる。
 * 登録の本文と、標準の`rotate-keys`の本文の両方を検査する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 * @see ../../http/routes/oauth-client-routes.worker.test.ts
 */
export const jwksSchema = v.strictObject({
  keys: v.pipe(
    v.array(v.unknown()),
    v.maxLength(JWKS_KEY_LIMIT),
    v.array(publicJwkSchema),
    v.minLength(1),
  ),
});

/**
 * ローカル開発用にHTTPで登録できるホスト。
 */
const LOCAL_DEVELOPMENT_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * リダイレクトURLとして登録できるか（HTTPSでloopbackでないホストか、ローカル開発用のホストのHTTPか）を判定する。
 * 独自スキーム、fragment、認証情報を含むURLは拒否する。
 * 一致確認でポートを除く扱い（RFC 8252）は、Better Authの標準の認可が行う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 * @see ./oauth-client.test.ts
 */
export function isAllowedRedirectUri(text: string): boolean {
  const url = URL.parse(text);
  if (url === null || text.includes("#") || url.username !== "" || url.password !== "") {
    return false;
  }
  if (url.protocol === "https:") return !isLoopbackHost(url.hostname);
  return url.protocol === "http:" && LOCAL_DEVELOPMENT_HOSTS.has(url.hostname);
}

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

/**
 * URLのホスト名がloopback（`localhost`、`127.0.0.0/8`、`[::1]`）かを判定する。
 * `URL`はIPv4・IPv6の書き方を正規化するため、正規化した表記で照合する。
 */
function isLoopbackHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "[::1]" || /^127\.\d+\.\d+\.\d+$/.test(hostname);
}
