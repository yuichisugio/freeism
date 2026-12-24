import { test as base } from "@playwright/test";

import { type App, startApp } from "./app-server.ts";
import { startExternalServices } from "./external-services.ts";
import { clearData, seedSampleData } from "./sample-data.ts";

interface TestFixtures {
  /** 見本の利用者として、ブラウザをログイン済みにする。 */
  signInAs: (userId: Parameters<App["createLoginCookies"]>[0]) => Promise<void>;
  sampleData: void;
}

/**
 * ビルド済みのアプリをブラウザで確かめるテスト。
 * テストごとに、D1の見本データと偽の接続先を初めの状態へ戻す。
 * ブラウザから手元以外への要求は、失敗にする。
 * @see ../fixtures/sample-accounts.ts
 */
export const test = base.extend<TestFixtures, { app: App }>({
  app: [
    // Playwrightは、使うフィクスチャがなくても、第1引数に分割代入を求める。
    // oxlint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const app = await startApp();
      await use(app);
      await app.close();
    },
    { scope: "worker" },
  ],
  sampleData: [
    async ({ app }, use) => {
      await clearData(app.database);
      await seedSampleData(app.database);
      const stopExternalServices = await startExternalServices();
      await use();
      await stopExternalServices();
    },
    { auto: true },
  ],
  context: async ({ context }, use) => {
    await context.route(
      ({ hostname }) => hostname !== "localhost" && !hostname.endsWith(".localhost"),
      (route) => route.abort(),
    );
    await use(context);
  },
  signInAs: async ({ app, context }, use) => {
    await use(async (userId) => {
      await context.addCookies(await app.createLoginCookies(userId));
    });
  },
});

export { expect } from "@playwright/test";
