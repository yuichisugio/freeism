import { test as base } from "@playwright/test";

import { createE2EDatabase, type E2EDatabase } from "./e2e-database";
import { type E2EServer, startE2EServer } from "./e2e-server";

/**
 * ローカルのE2Eで使うPlaywrightのテスト。
 * ビルドしたWorkerを、Playwrightのworkerごとに1回だけ起動する。
 * @see ./e2e-server.ts
 */
export const test = base.extend<object, { server: E2EServer }>({
  server: [
    // Playwrightのfixtureは、依存するfixtureを第1引数の分割代入で宣言するため、依存が無ければ空にする。
    // oxlint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const server = await startE2EServer();
      await use(server);
      await server.close();
    },
    { scope: "worker" },
  ],
  baseURL: ({ server }, use) => use(server.origin),
});

/**
 * ログインした状態から始めるテスト。
 * `signedInUserId`は、テストごとに自動で新しい利用者を作り、そのSessionのCookieをブラウザへ入れる。
 * Google・GitHubの画面は操作しない。
 * @see ./e2e-database.ts
 */
export const signedInTest = test.extend<{ signedInUserId: string }, { database: E2EDatabase }>({
  database: [
    async ({ server }, use) => use(await createE2EDatabase(server.env)),
    { scope: "worker" },
  ],

  signedInUserId: [
    async ({ context, database }, use) => {
      const userId = await database.insertUser();
      await context.addCookies(await database.sessionCookies(userId));
      await use(userId);
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";
