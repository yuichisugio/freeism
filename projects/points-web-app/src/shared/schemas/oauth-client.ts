import * as v from "valibot";

import { boundedArray } from "./common";
import { isHttpsUrl } from "./managed-target";

/**
 * OAuthクライアントの登録・更新の入力の形と制約。
 * サーバーの検証と、開発者向けの画面のフォームで共通に使う。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 */

// --------------------------------------------------

/**
 * 1人の利用者が管理者として所属できるOAuthクライアントの件数の上限。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
export const OAUTH_CLIENT_LIMIT_PER_USER = 5;

/**
 * OAuthクライアントの利用状態。
 * 標準の`disabled`が`true`のクライアントを`INACTIVE`とする。
 */
export const OAUTH_CLIENT_STATUSES = ["ACTIVE", "INACTIVE"] as const;

/**
 * 紹介URL・リダイレクトURLのバイト数の上限。
 */
const URL_MAX_BYTES = 2_048;

/**
 * 1つのクライアントに登録できるリダイレクトURLの件数の上限。
 */
const REDIRECT_URI_LIMIT = 10;

/**
 * 1つのJWKSに入れられる公開鍵の件数の上限。
 */
const JWKS_KEY_LIMIT = 10;

/**
 * 公開鍵の`kid`の文字数の上限。
 */
const KEY_ID_MAX_LENGTH = 256;

/**
 * ローカル開発用にHTTPで登録できるホスト。
 */
const LOCAL_DEVELOPMENT_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

// --------------------------------------------------

/**
 * アプリ名。
 * NFCへ正規化してから、Unicodeのコードポイント数で1〜100文字を検査する。
 */
export const oauthClientNameSchema = v.pipe(
  v.string(),
  v.normalize("NFC"),
  v.nonEmpty(),
  v.maxCodePoints(100),
);

/**
 * 紹介URL。
 * 2,048バイト以下のHTTPSのURLとする。
 */
export const oauthClientUriSchema = v.pipe(
  v.string(),
  v.maxBytes(URL_MAX_BYTES),
  v.url(),
  v.check(isHttpsUrl),
);

/**
 * 説明文。
 * NFCへ正規化してから、0〜500文字を検査し、空文字は未入力の`null`とする。
 */
export const oauthClientDescriptionSchema = v.pipe(
  v.string(),
  v.normalize("NFC"),
  v.maxCodePoints(500),
  v.transform((text) => (text === "" ? null : text)),
);

/**
 * リダイレクトURL。
 * 1〜10件の、2,048バイト以下で登録できるURLとする。
 */
export const redirectUrisSchema = v.pipe(
  boundedArray(
    v.pipe(v.string(), v.maxBytes(URL_MAX_BYTES), v.check(isAllowedRedirectUri)),
    REDIRECT_URI_LIMIT,
  ),
  v.minLength(1),
);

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
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 * @see ../../backend/http/routes/oauth-client-routes.worker.test.ts
 */
export const jwksSchema = v.strictObject({
  keys: v.pipe(
    v.array(v.unknown()),
    v.maxLength(JWKS_KEY_LIMIT),
    v.array(publicJwkSchema),
    v.minLength(1),
  ),
});

// --------------------------------------------------

/**
 * リダイレクトURLとして登録できるか（HTTPSでloopbackでないホストか、ローカル開発用のホストのHTTPか）を判定する。
 * 独自スキーム、fragment、認証情報を含むURLは拒否する。
 * 一致確認でポートを除く扱い（RFC 8252）は、Better Authの標準の認可が行う。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 * @see ../../backend/domain/oauth-clients/oauth-client.test.ts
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
 * URLのホスト名がloopback（`localhost`、`127.0.0.0/8`、`[::1]`）かを判定する。
 * `URL`はIPv4・IPv6の書き方を正規化するため、正規化した表記で照合する。
 */
function isLoopbackHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "[::1]" || /^127\.\d+\.\d+\.\d+$/.test(hostname);
}
