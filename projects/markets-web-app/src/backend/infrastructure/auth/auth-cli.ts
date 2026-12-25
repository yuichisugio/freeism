import { createAuth } from "./auth.ts";

/** 形式だけを満たす、署名に使えない鍵。 */
const SCHEMA_GENERATION_KEY = {
  kty: "OKP",
  crv: "Ed25519",
  x: "schema-generation",
  d: "schema-generation",
  kid: "schema-generation",
  alg: "EdDSA",
};

/**
 * `auth generate`が認証のスキーマを作るための、認証インスタンス。
 * 実行時と同じ設定を使い、値には接続しない仮の値を渡す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#バックエンド認証配信
 */
export const auth = createAuth({
  DB: {} as D1Database,
  APP_ENV: "development",
  APP_ORIGIN: "http://localhost:3001",
  OAUTH_PROXY_PRODUCTION_URL: "http://localhost:3001",
  BETTER_AUTH_SECRETS: "1:schema-generation-only-secret-0123456789",
  GOOGLE_CLIENT_ID: "schema-generation",
  GOOGLE_CLIENT_SECRET: "schema-generation",
  GITHUB_CLIENT_ID: "schema-generation",
  GITHUB_CLIENT_SECRET: "schema-generation",
  POINTS_PROVIDERS: [],
  POINTS_PROVIDER_KEYS: "{}",
  ACCOUNTS_ORIGIN: "http://localhost:3002",
  ACCOUNTS_CLIENT_ID: "schema-generation",
  ACCOUNTS_PROVIDER_KEYS: JSON.stringify({
    clientPrivateKeyJwk: SCHEMA_GENERATION_KEY,
    dpopPrivateKeyJwk: SCHEMA_GENERATION_KEY,
  }),
});
