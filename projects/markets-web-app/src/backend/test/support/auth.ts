import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { faker } from "@faker-js/faker";
import type { User } from "better-auth";
import { betterAuth } from "better-auth/minimal";
import { testUtils } from "better-auth/plugins";
import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";

import { createAuthOptions } from "../../infrastructure/auth/auth-options.ts";
import * as authSchema from "../../infrastructure/db/schema/auth.ts";

const authOptions = createAuthOptions(env);

/**
 * 実行時と同じ設定に、標準のテスト補助を加えた認証インスタンス。
 * 同じ鍵とD1を使うため、ここで作ったセッションは`createAuth(env)`でも有効になる。
 */
const testAuth = betterAuth({
  ...authOptions,
  plugins: [...authOptions.plugins, testUtils()],
  database: drizzleAdapter(drizzle(env.DB), { provider: "sqlite", schema: authSchema }),
});

/** 保存する値を指定できる、`user`の列。 */
type UserOverrides = Partial<
  Pick<typeof authSchema.user.$inferInsert, "name" | "role" | "profileStatus" | "externalAccounts">
>;

/** Markets本人を、D1に作る。 */
export async function createUser(overrides: UserOverrides = {}): Promise<User> {
  const { test } = await testAuth.$context;
  return test.saveUser(
    test.createUser({
      name: faker.person.fullName(),
      email: `${crypto.randomUUID()}@users.invalid`,
      emailVerified: false,
      ...overrides,
    }),
  );
}

/**
 * 本人のセッションを作り、Cookieを持つ要求ヘッダーを返す。
 * 停止中の本人のセッションは作れないため、停止の確認ではログインの後に停止する。
 */
export async function signIn(userId: string): Promise<Headers> {
  const { test } = await testAuth.$context;
  return test.getAuthHeaders({ userId });
}

/** ログイン済みの本人を作り、利用者IDと、Cookieを持つ要求ヘッダーを返す。 */
export async function createSignedInUser(
  overrides?: UserOverrides,
): Promise<{ userId: string; headers: Headers }> {
  const { id: userId } = await createUser(overrides);
  return { userId, headers: await signIn(userId) };
}
