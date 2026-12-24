import { generateKeyPairSync } from "node:crypto";

/**
 * テスト用のEd25519の秘密鍵を、JWKで生成する。
 */
function generatePrivateKeyJwk(kid: string) {
  const { privateKey } = generateKeyPairSync("ed25519");
  return { ...privateKey.export({ format: "jwk" }), kid, alg: "EdDSA", use: "sig" };
}

const POINTS_CLIENT_KEYS = {
  clientPrivateKeyJwk: generatePrivateKeyJwk("points-client"),
  dpopPrivateKeyJwk: generatePrivateKeyJwk("points-dpop"),
};

/**
 * テストで使うWorkerのsecret。
 * 実行のたびに鍵を作り、実際の資格情報は使わない。
 * 配信用のビルドの結合テストでも使うため、Pointsの鍵は、ローカルと配信先の接続先の両方に用意する。
 */
export const TEST_SECRETS = {
  BETTER_AUTH_SECRETS: "1:test-only-secret-that-is-longer-than-32-characters",
  POINTS_PROVIDER_KEYS: JSON.stringify({ local: POINTS_CLIENT_KEYS, freeism: POINTS_CLIENT_KEYS }),
  ACCOUNTS_PROVIDER_KEYS: JSON.stringify({
    clientPrivateKeyJwk: generatePrivateKeyJwk("accounts-client"),
    dpopPrivateKeyJwk: generatePrivateKeyJwk("accounts-dpop"),
  }),
  CLAIM_TOKEN_HMAC_KEY: "test-only-claim-token-hmac-key-0123456789",
  GOOGLE_CLIENT_ID: "test-google-client",
  GOOGLE_CLIENT_SECRET: "test-google-secret",
  GITHUB_CLIENT_ID: "test-github-client",
  GITHUB_CLIENT_SECRET: "test-github-secret",
};
