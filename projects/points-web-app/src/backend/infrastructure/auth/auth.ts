import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth/minimal";
import { drizzle } from "drizzle-orm/d1";

import * as authSchema from "../db/schema/auth";
import { createAuthOptions } from "./auth-options";

/**
 * D1を保存先とするBetter Authのインスタンスを作る。
 */
function createAuth(env: Env) {
  return betterAuth({
    ...createAuthOptions(env),
    database: drizzleAdapter(drizzle(env.DB), { provider: "sqlite", schema: authSchema }),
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
