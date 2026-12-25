import { test as base } from "@playwright/test";

import { type E2EDatabase, openE2EDatabase } from "./e2e-database";

/**
 * ローカルのE2Eで使うPlaywrightのテスト。
 * `database`はPlaywrightのworkerごとに1回だけD1へ接続する。
 * `signedInUserId`は、テストごとに自動で新しい利用者を作り、そのSessionのCookieをブラウザへ入れる。
 * Google・GitHubの画面は操作せず、ログインした状態から始める。
 * @see ./e2e-database.ts
 */
export const test = base.extend<{ signedInUserId: string }, { database: E2EDatabase }>({
  database: [
    // Playwrightのfixtureは、依存するfixtureを第1引数の分割代入で宣言するため、依存が無ければ空にする。
    // oxlint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const database = await openE2EDatabase();
      await use(database);
      await database.dispose();
    },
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
