import { type BrowserContext, expect, type Page, test as base } from "@playwright/test";

import { type App, startApp } from "./app-server.ts";
import { startExternalServices } from "./external-services.ts";
import { clearData, seedSampleData } from "./sample-data.ts";

type SampleUser = Parameters<App["createLoginCookies"]>[0];

interface TestFixtures {
  /** 見本の利用者として、`page`のブラウザをログイン済みにする。 */
  signInAs: (userId: SampleUser) => Promise<void>;
  /** `page`とは別のブラウザを、見本の利用者としてログイン済みにして開く。 */
  openPageAs: (userId: SampleUser) => Promise<Page>;
  /** 開催中のオークションの終了時刻を、現在から`offset`ミリ秒後にする。 */
  moveEnd: (auctionId: string, offset: number) => Promise<void>;
  /** 開催中のオークションの終了時刻を今にして終了させ、一括精算が確定するまで待つ。 */
  endAuction: (auctionId: string) => Promise<void>;
  sampleData: void;
}

/**
 * ビルド済みのアプリをブラウザで確かめるテスト。
 * テストごとに、D1の見本データと偽の接続先を初めの状態へ戻す。
 * どのブラウザでも、手元以外への要求は失敗にし、CSPの違反と画面の例外が1つもないことを確かめる。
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
    const problems = await guard(context);
    await use(context);
    expect(problems).toEqual([]);
  },
  signInAs: async ({ app, context }, use) => {
    await use(async (userId) => {
      await context.addCookies(await app.createLoginCookies(userId));
    });
  },
  openPageAs: async ({ app, browser }, use) => {
    const contexts: BrowserContext[] = [];
    const problems: string[][] = [];
    await use(async (userId) => {
      const context = await browser.newContext();
      contexts.push(context);
      problems.push(await guard(context));
      await context.addCookies(await app.createLoginCookies(userId));
      return context.newPage();
    });
    await Promise.all(contexts.map((context) => context.close()));
    expect(problems.flat()).toEqual([]);
  },
  moveEnd: async ({ app }, use) => {
    await use(async (auctionId, offset) => {
      await app.database
        .prepare("UPDATE auction SET ends_at = ? WHERE id = ?")
        .bind(Date.now() + offset, auctionId)
        .run();
    });
  },
  // AuctionRoomは状態をD1から読むため、終了時刻を変えてからCronで起こすと、実際の時刻を待たずに終了する。
  // 予定の時刻のアラームで終了することは、`auction-room.worker.test.ts`で確かめる。
  endAuction: async ({ app, moveEnd }, use) => {
    await use(async (auctionId) => {
      await moveEnd(auctionId, 0);
      await app.runCron();
      // 引き落としは、Cronの後にAuctionRoomのアラームで進む。
      await expect
        .poll(() =>
          app.database
            .prepare(
              "SELECT status FROM settlement WHERE auction_id = ? AND points_connection_id IS NULL",
            )
            .bind(auctionId)
            .first("status"),
        )
        .toBe("SETTLED");
    });
  },
});

export { expect };

/** 手元以外への要求を失敗にし、これから起きるCSPの違反と画面の例外を集める。 */
async function guard(context: BrowserContext): Promise<string[]> {
  const problems: string[] = [];
  context.on("console", (message) => {
    if (message.text().includes("Content Security Policy")) problems.push(message.text());
  });
  context.on("weberror", (webError) => problems.push(String(webError.error())));
  await context.route(
    ({ hostname }) => hostname !== "localhost" && !hostname.endsWith(".localhost"),
    (route) => route.abort(),
  );
  return problems;
}
