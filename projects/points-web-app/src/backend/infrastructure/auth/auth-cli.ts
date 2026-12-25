import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth/minimal";
import { drizzle } from "drizzle-orm/d1";

import { createAuthOptions } from "./auth-options";

/**
 * Better AuthのCLIが認証スキーマを生成するための認証インスタンス。
 * 実行時と同じ`createAuthOptions()`を、生成用の仮の値と接続先のない保存先で組み立てる。
 * OAuth Providerの`allowClientKeyRotation`は保存先がメモリだと起動を拒むため、接続しないD1のDrizzle adapterを渡す。
 * Pointsのプロジェクト直下で次を実行する。
 * `pnpm exec auth generate --config src/backend/infrastructure/auth/auth-cli.ts --adapter drizzle --dialect sqlite --output src/backend/infrastructure/db/schema/auth.ts --yes`
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#バックエンド認証配信
 */
export const auth = betterAuth({
  ...createAuthOptions(
    {
      APP_ENV: "local",
      APP_ORIGIN: "http://localhost:3000",
      BETTER_AUTH_SECRETS: "1:schema-generation-secret-at-least-32-characters",
      GOOGLE_CLIENT_ID: "schema-generation-google-client-id",
      GOOGLE_CLIENT_SECRET: "schema-generation-google-client-secret",
      GITHUB_CLIENT_ID: "schema-generation-github-client-id",
      GITHUB_CLIENT_SECRET: "schema-generation-github-client-secret",
      ACCOUNTS_KEY_ENCRYPTION_KEY: "c2NoZW1hLWdlbmVyYXRpb24ta2V5LTMyLWJ5dGVzLTE=",
    },
    // スキーマの生成では要求を受けないため、接続先・クライアントを読まず、通知も保存しない。
    {
      accountsConnections: { findActiveSecret: async () => null },
      notifications: { saveAdminRoleChange: async () => {} },
      oauthClients: { countManagedClients: async () => 0 },
    },
  ),
  database: drizzleAdapter(drizzle({} as D1Database), { provider: "sqlite" }),
});
