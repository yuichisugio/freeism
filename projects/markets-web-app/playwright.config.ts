import { defineConfig, devices } from "@playwright/test";

/**
 * ブラウザ・API・DBを通したE2Eの設定。
 * アプリは`e2e-test.ts`が`localhost:3001`で起動し、1つのDBをテストごとに初めの状態へ戻すため、並列には実行しない。
 * @see ./docs/specification/v0.2.1/details/all.ja.md#開発品質検査テスト
 */
export default defineConfig({
  testDir: "src/shared/test/e2e",
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  // 複数の利用者の操作を続ける流れは、標準の30秒では足りない環境がある。
  timeout: 90_000,
  // 画面は精算の結果を5秒ごとに取り直すため、標準の5秒より長く待つ。
  expect: { timeout: 15_000 },
  use: {
    // 見つからない要素の操作を、テストの時間切れまで待たずに失敗にする。
    actionTimeout: 15_000,
    ...devices["Desktop Chrome"],
    // インストール済みのGoogle Chromeを、一時的なプロフィールで使う。
    channel: "chrome",
    baseURL: "http://localhost:3001",
    locale: "ja-JP",
    // 日時の入力欄は現地時刻で書くため、実行する場所によらず固定する。
    timezoneId: "Asia/Tokyo",
    trace: "retain-on-failure",
  },
});
