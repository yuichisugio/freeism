import { tmpdir } from "node:os";
import { resolve } from "node:path";

import { defineConfig } from "@playwright/test";

import { E2E_ORIGIN, e2eServerCommand } from "./src/shared/test/support/e2e-server";

// PlaywrightはSIGINTの中断でだけwebServerを止め、SIGTERMで終わるとWranglerのdevとworkerdが残る。
// SIGTERMを受けたらSIGINTを送り直し、標準の中断の流れでwebServerを止める。
process.once("SIGTERM", () => process.kill(process.pid, "SIGINT"));

/**
 * ローカルのE2Eの設定。
 * `vp build`の出力をWranglerのdevで起動し、ブラウザからAPI・D1までを通して確かめる。
 * 配信後の疎通確認は`playwright.smoke.config.ts`で行う。
 * @see ./docs/specification/v0.2.1/details/all.ja.md#開発品質検査テスト
 */
export default defineConfig({
  outputDir: process.env.PLAYWRIGHT_OUTPUT_DIR ?? resolve(tmpdir(), "points-playwright-results"),
  testDir: "./src/shared/test/e2e",
  testIgnore: "smoke/**",
  forbidOnly: process.env.CI !== undefined,
  // テスト側の前提のデータの投入とWorkerが、同じローカルのD1へ別のプロセスから書くと競合する。
  // そのため、1つのworkerで順に実行する。
  workers: 1,
  use: {
    baseURL: E2E_ORIGIN,
    // 表示言語はブラウザの言語から決まるため、日本語に固定する。
    locale: "ja-JP",
    trace: "retain-on-failure",
  },
  webServer: {
    command: e2eServerCommand(),
    url: E2E_ORIGIN,
  },
});
