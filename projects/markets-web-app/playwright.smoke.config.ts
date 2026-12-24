import { defineConfig, devices } from "@playwright/test";

/**
 * 配信後の疎通確認の設定。
 * `SMOKE_BASE_URL`の配信先を、`--project`で選んだ環境の期待どおりかを確かめる。
 * stagingとPRプレビューは画面と静的ファイルにBASIC認証が掛かるため、どちらも`staging`を選ぶ。
 * @example SMOKE_BASE_URL=https://staging.markets.freeism.app pnpm run test:smoke --project staging
 * @see ./docs/specification/v0.2.1/details/all.ja.md#実環境での確認
 */
export default defineConfig({
  testDir: "src/shared/test/smoke",
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    // インストール済みのGoogle Chromeを、一時的なプロフィールで使う。
    channel: "chrome",
    baseURL: process.env.SMOKE_BASE_URL,
    locale: "ja-JP",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "staging", testMatch: ["api.spec.ts", "basic-auth.spec.ts"] },
    { name: "production", testMatch: ["api.spec.ts", "public-files.spec.ts", "screens.spec.ts"] },
  ],
});
