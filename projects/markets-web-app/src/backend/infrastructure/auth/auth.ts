import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth/minimal";
import { drizzle } from "drizzle-orm/d1";

import * as authSchema from "../db/schema/auth.ts";
import { type AuthEnv, createAuthOptions } from "./auth-options.ts";

/**
 * D1へ保存するBetter Authのインスタンスを作る。
 * HTTPの入口は`handler`、サーバーからの呼び出しは`api`を使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 */
export function createAuth(env: AuthEnv & Pick<Env, "DB">) {
  return betterAuth({
    ...createAuthOptions(env),
    database: drizzleAdapter(drizzle(env.DB), { provider: "sqlite", schema: authSchema }),
  });
}

export type Auth = ReturnType<typeof createAuth>;
