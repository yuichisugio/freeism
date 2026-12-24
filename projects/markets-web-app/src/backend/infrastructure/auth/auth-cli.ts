import { createAuth } from "./auth.ts";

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
});
