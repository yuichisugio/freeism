import { tmpdir } from "node:os";
import { resolve } from "node:path";

import { defineConfig } from "@playwright/test";

/**
 * BASIC認証の資格情報。
 * 渡されたときだけ、認証後の画面と静的ファイルも確かめる。
 */
const basicAuthUsername = process.env.POINTS_SMOKE_BASIC_AUTH_USERNAME;
const basicAuthPassword = process.env.POINTS_SMOKE_BASIC_AUTH_PASSWORD;

/**
 * 配信後の疎通確認の設定。
 * `POINTS_SMOKE_BASE_URL`の配信先を、`POINTS_SMOKE_ENVIRONMENT`（staging・preview・production）に応じて確かめる。
 * @see ./src/shared/test/support/smoke-fixtures.ts
 * @see ./docs/specification/v0.2.1/details/all.ja.md#実環境での確認
 */
export default defineConfig({
  outputDir:
    process.env.PLAYWRIGHT_OUTPUT_DIR ?? resolve(tmpdir(), "points-playwright-smoke-results"),
  testDir: "./src/shared/test/e2e/smoke",
  forbidOnly: process.env.CI !== undefined,
  use: {
    baseURL: process.env.POINTS_SMOKE_BASE_URL,
    httpCredentials:
      basicAuthUsername && basicAuthPassword
        ? { username: basicAuthUsername, password: basicAuthPassword }
        : undefined,
    locale: "ja-JP",
    trace: "retain-on-failure",
  },
});
