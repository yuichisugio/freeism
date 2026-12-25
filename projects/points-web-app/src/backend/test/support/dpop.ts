import { encodeBase64Url } from "../../infrastructure/accounts/base64url";

/**
 * DPoP proofに署名する、OAuthクライアントのEd25519の鍵の組。
 */
export type DpopTestKey = CryptoKeyPair;

/**
 * DPoP proofの`htm`・`htu`と、資源APIで付ける`ath`の元のAccess Token。
 */
export interface DpopProofTarget {
  method: string;
  url: string;
  accessToken?: string;
}

/**
 * DPoP proofに署名するEd25519の鍵の組を作る。
 */
export async function generateDpopTestKey(): Promise<DpopTestKey> {
  return (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
}

/**
 * DPoP proof（RFC 9449）を署名して作る。
 * Token取得では`accessToken`を省き、資源APIの要求では`ath`を付ける。
 * `htm`には`QUERY`もそのまま入れられる。
 */
export async function createDpopTestProof(
  key: DpopTestKey,
  { method, url, accessToken }: DpopProofTarget,
): Promise<string> {
  const { kty, crv, x } = await crypto.subtle.exportKey("jwk", key.publicKey);
  const ath =
    accessToken === undefined
      ? undefined
      : encodeBase64Url(
          new Uint8Array(
            await crypto.subtle.digest("SHA-256", new TextEncoder().encode(accessToken)),
          ),
        );
  const header = encodeJson({ alg: "EdDSA", typ: "dpop+jwt", jwk: { kty, crv, x } });
  const payload = encodeJson({
    htm: method,
    htu: url,
    iat: Math.floor(Date.now() / 1000),
    jti: crypto.randomUUID(),
    ath,
  });
  const signingInput = `${header}.${payload}`;
  const signature = await crypto.subtle.sign(
    { name: "Ed25519" },
    key.privateKey,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${encodeBase64Url(new Uint8Array(signature))}`;
}

/**
 * DPoPの公開鍵のJWK Thumbprint（RFC 7638）を求める。
 * Access Tokenの`cnf.jkt`と比べるために使う。
 */
export async function jwkThumbprintOf(key: DpopTestKey): Promise<string> {
  const { crv, kty, x } = await crypto.subtle.exportKey("jwk", key.publicKey);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify({ crv, kty, x })),
  );
  return encodeBase64Url(new Uint8Array(digest));
}

/**
 * JSONをbase64urlの文字列にする。
 */
function encodeJson(value: unknown): string {
  return encodeBase64Url(new TextEncoder().encode(JSON.stringify(value)));
}
