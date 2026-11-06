import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth/minimal";
import { drizzle } from "drizzle-orm/d1";

import { D1AccountsConnectionRepository } from "../db/repositories/d1-accounts-connection-repository";
import { D1NotificationRepository } from "../db/repositories/d1-notification-repository";
import { D1OAuthClientRepository } from "../db/repositories/d1-oauth-client-repository";
import * as authSchema from "../db/schema/auth";
import { createAuthOptions } from "./auth-options";

/**
 * D1を保存先とするBetter Authのインスタンスを作る。
 * OAuth Proxyを経由する連携のテストでは、originを変えた環境で作る。
 * @see ./accounts-linking-oauth-proxy.worker.test.ts
 */
export function createAuth(env: Env) {
  const db = drizzle(env.DB);
  return betterAuth({
    ...createAuthOptions(env, {
      accountsConnections: new D1AccountsConnectionRepository(db),
      notifications: new D1NotificationRepository(db),
      oauthClients: new D1OAuthClientRepository(db),
    }),
    database: drizzleAdapter(db, { provider: "sqlite", schema: authSchema }),
  });
}

let auth: ReturnType<typeof createAuth> | undefined;

/**
 * Better Authのインスタンスを返す。
 * isolateごとに最初の要求で1回だけ作り、以降の要求では同じインスタンスを使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 */
export function getAuth(env: Env) {
  auth ??= createAuth(env);
  return auth;
}
