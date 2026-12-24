import { defineConfig, devices } from "@playwright/test";

/**
 * ブラウザ・API・DBを通したE2Eの設定。
 * アプリは`e2e-test.ts`が`localhost:3001`で起動するため、並列には実行しない。
 * @see ./docs/specification/v0.2.1/details/all.ja.md#開発品質検査テスト
 */
export default defineConfig({
  testDir: "src/shared/test/e2e",
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    // インストール済みのGoogle Chromeを、一時的なプロフィールで使う。
    channel: "chrome",
    baseURL: "http://localhost:3001",
    locale: "ja-JP",
    trace: "retain-on-failure",
  },
});
