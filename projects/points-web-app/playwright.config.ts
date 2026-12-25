import { tmpdir } from "node:os";
import { resolve } from "node:path";

import { defineConfig } from "@playwright/test";

/**
 * ローカルのE2Eの設定。
 * `vp build`の出力を`e2e-fixtures.ts`で起動し、ブラウザからAPI・D1までを通して確かめる。
 * 配信後の疎通確認は`playwright.smoke.config.ts`で行う。
 * @see ./docs/specification/v0.2.1/details/all.ja.md#開発品質検査テスト
 */
export default defineConfig({
  outputDir: process.env.PLAYWRIGHT_OUTPUT_DIR ?? resolve(tmpdir(), "points-playwright-results"),
  testDir: "./src/shared/test/e2e",
  testIgnore: "smoke/**",
  forbidOnly: process.env.CI !== undefined,
  // Workerのサーバーを1つだけ起動し、順に実行する。
  workers: 1,
  use: {
    // 表示言語はブラウザの言語から決まるため、日本語に固定する。
    locale: "ja-JP",
    trace: "retain-on-failure",
  },
});
