import { cloudflare } from "@cloudflare/vite-plugin";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { configDefaults, defineConfig } from "vite-plus";

/**
 * D1のマイグレーションの置き場所。
 * `drizzle.config.ts`の`out`と`wrangler.jsonc`の`migrations_dir`も同じ場所にする。
 */
const D1_MIGRATIONS_DIR = "src/backend/infrastructure/db/drizzle";

/**
 * Workersのテストで使うsecrets。
 * 外部のGoogle・GitHubへの通信はテスト用の応答へ置き換えるため、実際の資格情報は使わない。
 */
const WORKER_TEST_SECRETS = {
  BETTER_AUTH_SECRETS: "1:worker-test-secret-value-at-least-32-characters",
  GOOGLE_CLIENT_ID: "worker-test-google-client-id",
  GOOGLE_CLIENT_SECRET: "worker-test-google-client-secret",
  GITHUB_CLIENT_ID: "worker-test-github-client-id",
  GITHUB_CLIENT_SECRET: "worker-test-github-client-secret",
  ACCOUNTS_KEY_ENCRYPTION_KEY: "d29ya2VyLXRlc3Qta2V5LWVuY3J5cHRpb24ta2V5LTE=",
};

/**
 * 開発・ビルド・テストの設定。
 * 画面はTanStack StartのSPAとし、Cloudflare Vite pluginでWorkerと静的ファイルを結び付ける。
 * @see ./docs/specification/v0.2.1/details/all.ja.md#開発品質検査テスト
 */
export default defineConfig(({ mode }) => ({
  // テストは各projectで実行環境を用意するため、画面とWorkerのビルド用のプラグインを読み込まない。
  plugins:
    mode === "test"
      ? []
      : [
          cloudflare({ viteEnvironment: { name: "ssr" } }),
          tanstackStart({
            srcDirectory: "src/frontend",
            router: { routeFileIgnorePattern: "\\.test\\." },
            // srcDirectoryからの相対パスで、Workerの配信入口を指定する。
            server: { entry: "../backend/server.ts" },
            spa: {
              enabled: true,
              prerender: { outputPath: "/index.html", crawlLinks: false, retryCount: 0 },
            },
          }),
          react(),
        ],
  // Google・GitHubのcallbackに登録したローカルのoriginに合わせる。
  server: { port: 3000, strictPort: true },
  test: {
    // テストがまだないprojectを、失敗として扱わない。
    passWithNoTests: true,
    coverage: { provider: "istanbul" },
    projects: [
      {
        test: {
          name: "unit",
          include: ["src/{backend,shared}/**/*.test.ts"],
          exclude: [
            ...configDefaults.exclude,
            "**/*.worker.test.ts",
            "src/backend/test/integration/**",
            "src/shared/test/e2e/**",
          ],
          environment: "node",
        },
      },
      {
        test: {
          name: "frontend",
          include: ["src/frontend/**/*.test.{ts,tsx}"],
          environment: "happy-dom",
        },
      },
      {
        // テストと対象の処理をworkerd内で動かし、D1へはsetupFilesでマイグレーションを適用する。
        // varsは`wrangler.jsonc`のローカルの値を使い、secretsはテスト用の値をここで渡す。
        plugins: [
          cloudflareTest(async () => ({
            main: "./src/backend/test/support/worker-entry.ts",
            wrangler: { configPath: "./wrangler.jsonc" },
            miniflare: {
              bindings: {
                ...WORKER_TEST_SECRETS,
                TEST_MIGRATIONS: await readD1Migrations({ migrationsDir: D1_MIGRATIONS_DIR }),
              },
            },
          })),
        ],
        test: {
          name: "worker",
          include: ["src/backend/**/*.worker.test.ts"],
          setupFiles: [
            "./src/backend/test/support/apply-d1-migrations.ts",
            "./src/backend/test/support/setup-outbound-network.ts",
          ],
        },
      },
      {
        // `vp build`の出力`dist/server/wrangler.json`を、Wranglerの`createTestHarness()`で起動して確かめる。
        test: {
          name: "integration",
          include: ["src/backend/test/integration/**/*.test.ts"],
          environment: "node",
        },
      },
    ],
  },
}));
