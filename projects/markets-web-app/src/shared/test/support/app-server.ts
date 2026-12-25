import "./local-fetch.ts";

import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { createTestServer } from "@cloudflare/test-server";
import { betterAuth } from "better-auth/minimal";
import { testUtils } from "better-auth/plugins";
import { bindings } from "cf/config";
import { drizzle } from "drizzle-orm/d1";

import { createAuthOptions } from "../../../backend/infrastructure/auth/auth-options.ts";
import * as authSchema from "../../../backend/infrastructure/db/schema/auth.ts";
import { TEST_SECRETS } from "../../../backend/test/support/test-secrets.ts";
import type { SampleUserId } from "../fixtures/sample-accounts.ts";
import { startFrontProxy } from "./front-proxy.ts";
import { LOCAL_AUTH_ENV } from "./local-env.ts";

/** ビルド済みのアプリ。 */
export interface App {
  /** テストから直接読み書きする、アプリのD1。 */
  database: D1Database;
  /** 5分ごとのCronの処理を、今すぐ実行する。 */
  runCron(): Promise<void>;
  /** 本人としてログイン済みのCookieを、Playwrightの形で返す。 */
  createLoginCookies(userId: SampleUserId | `crowd-${string}`): Promise<LoginCookie[]>;
  close(): Promise<void>;
}

type LoginCookie = Awaited<ReturnType<ReturnType<typeof createTestAuth>["getCookies"]>>[number];

/**
 * `vp build`の成果物を、偽の接続先につないで`localhost:3001`で動かす。
 * D1には全マイグレーションを当て、見本データは入れない。
 * 接続先は、`startExternalServices()`で別に起動する。
 */
export async function startApp(): Promise<App> {
  const server = createTestServer({
    remoteBindings: false,
    workers: [
      {
        projectDir: ".",
        envOverrides: Object.fromEntries(
          Object.entries(TEST_SECRETS).map(([name, value]) => [name, bindings.text(value)]),
        ),
      },
    ],
  });
  const { url } = await server.listen();
  const worker = server.getWorker();
  await worker.applyD1Migrations("DB", { dir: "src/backend/infrastructure/db/drizzle" });
  const { DB: database } = await worker.getEnv<Pick<Env, "DB">>();
  const proxy = await startFrontProxy(Number(url.port));
  const testAuth = createTestAuth(database);
  return {
    database,
    runCron: async () => {
      await worker.scheduled({ cron: "*/5 * * * *" });
    },
    createLoginCookies: (userId) => testAuth.getCookies({ userId, domain: "localhost" }),
    close: async () => {
      proxy.closeAllConnections();
      proxy.close();
      await server.close();
    },
  };
}

/** 実行時と同じ設定に、ログイン済みのCookieを作る標準のテスト補助を加える。 */
function createTestAuth(database: D1Database) {
  const options = createAuthOptions(LOCAL_AUTH_ENV);
  const auth = betterAuth({
    ...options,
    plugins: [...options.plugins, testUtils()],
    database: drizzleAdapter(drizzle(database), { provider: "sqlite", schema: authSchema }),
  });
  return {
    getCookies: async (target: { userId: string; domain: string }) => {
      const { test } = await auth.$context;
      return test.getCookies(target);
    },
  };
}
