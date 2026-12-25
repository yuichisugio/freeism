import * as v from "valibot";

import { ACCOUNTS_PROVIDER_ID, POINTS_PROVIDER_ID_PREFIX } from "../../../shared/contracts/auth.ts";

/** Points連携の`providerId`に一致する、SQLの`LIKE`のパターン。 */
export const POINTS_PROVIDER_ID_PATTERN = `${POINTS_PROVIDER_ID_PREFIX}%`;

const privateKeySchema = v.object({
  kty: v.literal("OKP"),
  crv: v.literal("Ed25519"),
  x: v.string(),
  d: v.string(),
  kid: v.string(),
  alg: v.literal("EdDSA"),
});

const clientKeysSchema = v.object({
  clientPrivateKeyJwk: privateKeySchema,
  dpopPrivateKeyJwk: privateKeySchema,
});

/** Ed25519の秘密鍵。 */
export type OAuthPrivateKey = v.InferOutput<typeof privateKeySchema>;

/** 接続先に登録した、MarketsのOAuthクライアント。 */
export interface OAuthClient extends v.InferOutput<typeof clientKeysSchema> {
  /** Better Authの認証元のID。 */
  providerId: string;
  /** 接続先のorigin。issuerと同じ値とする。 */
  origin: string;
  clientId: string;
}

/** Pointsの接続先に登録したOAuthクライアント。 */
export interface PointsOAuthClient extends OAuthClient {
  /** Points APIのリソース。 */
  resource: string;
}

/** 接続先の設定に使う変数とsecret。 */
export type OAuthClientEnv = Pick<
  Env,
  | "POINTS_PROVIDERS"
  | "POINTS_PROVIDER_KEYS"
  | "ACCOUNTS_ORIGIN"
  | "ACCOUNTS_CLIENT_ID"
  | "ACCOUNTS_PROVIDER_KEYS"
>;

/**
 * Pointsの接続先と、その鍵を組み合わせる。
 * 鍵のない接続先か、形式の違う鍵があれば例外を投げる。
 * 接続先を足すときは鍵を先に登録するため、接続先のない鍵は認める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#接続先の設定
 */
export function readPointsClients(env: OAuthClientEnv): PointsOAuthClient[] {
  return env.POINTS_PROVIDERS.map(({ id, origin, resource, clientId }) => ({
    providerId: `${POINTS_PROVIDER_ID_PREFIX}${id}`,
    origin,
    resource,
    clientId,
    ...v.parse(v.object({ [id]: clientKeysSchema }), JSON.parse(env.POINTS_PROVIDER_KEYS))[id]!,
  }));
}

/**
 * Accountsの接続先と、その鍵を組み合わせる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#accountsの接続先と鍵
 */
export function readAccountsClient(env: OAuthClientEnv): OAuthClient {
  return {
    providerId: ACCOUNTS_PROVIDER_ID,
    origin: env.ACCOUNTS_ORIGIN,
    clientId: env.ACCOUNTS_CLIENT_ID,
    ...v.parse(clientKeysSchema, JSON.parse(env.ACCOUNTS_PROVIDER_KEYS)),
  };
}
