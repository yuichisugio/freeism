import {
  CLIENT_ASSERTION_TYPE,
  deriveDpopAth,
  getOAuth2Tokens,
  type OAuth2Tokens,
  signPrivateKeyJwtClientAssertion,
} from "better-auth/oauth2";
import { SignJWT } from "jose";
import * as v from "valibot";

import { ExternalServiceError } from "../../usecases/ports/external-service-error.ts";
import type { OAuthClient, OAuthPrivateKey } from "./oauth-client-config.ts";

/**
 * PointsとAccountsへの、OAuthクライアントとしての要求。
 * クライアント認証は`private_key_jwt`、トークンの結び付けはDPoPで行い、どちらも`EdDSA`で署名する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthクライアントと鍵
 */

/** 外部への要求1回の、既定の待機時間の上限。 */
const REQUEST_TIMEOUT_MS = 8_000;

const CLIENT_ASSERTION_LIFETIME_SECONDS = 60;

/** discoveryで取得した、接続先のエンドポイント。 */
interface OAuthServerMetadata {
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
}

/**
 * discoveryの文書を取得し、issuerと各エンドポイントが接続先と同じoriginであることを確かめる。
 * 認証元の登録と、トークンの取得・更新の前に呼ぶ。
 */
export async function discoverOAuthServer({ origin }: OAuthClient): Promise<OAuthServerMetadata> {
  const response = await fetch(getDiscoveryUrl(origin), {
    redirect: "manual",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const sameOriginUrl = v.pipe(
    v.string(),
    v.check((url) => URL.parse(url)?.origin === origin),
  );
  return v.parse(
    v.object({
      issuer: v.literal(origin),
      authorization_endpoint: sameOriginUrl,
      token_endpoint: sameOriginUrl,
      jwks_uri: sameOriginUrl,
    }),
    await response.json(),
  );
}

/** discoveryの文書のURLを返す。 */
export function getDiscoveryUrl(origin: string): string {
  return `${origin}/.well-known/openid-configuration`;
}

/**
 * トークンを要求する。
 * `parameters`には、`grant_type`と、grantごとの項目を入れる。
 * 接続先が失敗を返したら`ExternalServiceError`を投げ、応答を受け取れなければ`fetch()`の例外をそのまま投げる。
 */
export async function requestTokens(
  client: OAuthClient,
  tokenEndpoint: string,
  parameters: Record<string, string>,
): Promise<OAuth2Tokens> {
  const response = await fetch(tokenEndpoint, {
    method: "POST",
    redirect: "manual",
    headers: {
      DPoP: await createDpopProof(client.dpopPrivateKeyJwk, { method: "POST", url: tokenEndpoint }),
    },
    body: new URLSearchParams({
      ...parameters,
      client_id: client.clientId,
      client_assertion_type: CLIENT_ASSERTION_TYPE,
      client_assertion: await signPrivateKeyJwtClientAssertion({
        clientId: client.clientId,
        tokenEndpoint,
        privateKeyJwk: client.clientPrivateKeyJwk,
        expiresIn: CLIENT_ASSERTION_LIFETIME_SECONDS,
      }),
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    const body = v.safeParse(
      v.object({ error: v.string() }),
      await response.json().catch(() => undefined),
    );
    throw new ExternalServiceError({
      status: response.status,
      code: body.success ? body.output.error : undefined,
      // 接続先が使うBetter Authは、回数制限の待ち時間を`X-Retry-After`で返す。
      retryAfter:
        response.headers.get("Retry-After") ?? response.headers.get("X-Retry-After") ?? undefined,
    });
  }
  return getOAuth2Tokens(v.parse(tokenResponseSchema, await response.json()));
}

/** 資源APIへの要求。 */
interface ResourceRequest {
  method: "QUERY" | "POST";
  url: string;
  /** 省くと、認証のヘッダーを付けない。本文にトークンとproofを入れる一括精算で使う。 */
  accessToken?: string;
  body: object;
  idempotencyKey?: string;
  timeoutMs?: number;
}

/**
 * 接続先の資源APIへJSONの本文を送る。
 * 応答の状態コードと本文は、呼び出し側が確かめる。
 */
export async function requestResource(
  { dpopPrivateKeyJwk }: OAuthClient,
  {
    method,
    url,
    accessToken,
    body,
    idempotencyKey,
    timeoutMs = REQUEST_TIMEOUT_MS,
  }: ResourceRequest,
): Promise<Response> {
  return fetch(url, {
    method,
    redirect: "manual",
    headers: {
      ...(accessToken !== undefined && {
        Authorization: `DPoP ${accessToken}`,
        DPoP: await createDpopProof(dpopPrivateKeyJwk, { method, url, accessToken }),
      }),
      ...(idempotencyKey !== undefined && { "Idempotency-Key": idempotencyKey }),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
}

/**
 * DPoP proofを作る。
 * 資源APIへ送るproofには`accessToken`を渡し、そのハッシュを`ath`へ入れる。
 * proofは1回しか使えないため、送信のたびに作り直す。
 */
export async function createDpopProof(
  privateKeyJwk: OAuthPrivateKey,
  { method, url, accessToken }: { method: string; url: string; accessToken?: string },
): Promise<string> {
  const { kty, crv, x, alg } = privateKeyJwk;
  return new SignJWT({
    htm: method,
    htu: url,
    ...(accessToken !== undefined && { ath: await deriveDpopAth(accessToken) }),
  })
    .setProtectedHeader({ typ: "dpop+jwt", alg, jwk: { kty, crv, x } })
    .setJti(crypto.randomUUID())
    .setIssuedAt()
    .sign(privateKeyJwk);
}

// --------------------------------------------------

const tokenResponseSchema = v.object({
  access_token: v.string(),
  token_type: v.string(),
  expires_in: v.number(),
  refresh_token: v.optional(v.string()),
  id_token: v.optional(v.string()),
  scope: v.optional(v.string()),
});
