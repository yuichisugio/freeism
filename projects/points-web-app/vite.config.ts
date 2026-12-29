import { cloudflare } from "@cloudflare/vite-plugin";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { configDefaults, defineConfig } from "vite-plus";

import { TEST_SECRETS } from "./src/backend/test/support/test-secrets";
import { documentAssets } from "./src/frontend/scripts/document-assets";
import { placeholderCheck } from "./src/shared/scripts/placeholder-check";
import { staticSecurityHeaders } from "./src/shared/scripts/static-security-headers";

/**
 * D1のマイグレーションの置き場所。
 * `drizzle.config.ts`の`out`も同じ場所にする。
 */
const D1_MIGRATIONS_DIR = "src/backend/infrastructure/db/drizzle";

/**
 * ビルド時に静的生成するページと、その出力先。
 * 経路の`ssr: true`と合わせて、本文を含むHTMLを出力する。
 * @see ./docs/specification/v0.2.1/details/all.ja.md#画面静的ファイルビルド
 */
const STATIC_PAGES = [
  { path: "/terms", outputPath: "/terms.html" },
  { path: "/privacy", outputPath: "/privacy.html" },
  { path: "/docs/", outputPath: "/docs/index.html" },
  { path: "/docs/concept", outputPath: "/docs/concept.html" },
  { path: "/docs/usage", outputPath: "/docs/usage.html" },
  { path: "/docs/api", outputPath: "/docs/api.html" },
  { path: "/licenses", outputPath: "/licenses.html" },
];

/**
 * 開発・ビルド・lint・テストの設定。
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
            // 静的生成の対象は`pages`に明示したページだけとする。
            prerender: {
              enabled: true,
              autoStaticPathsDiscovery: false,
              crawlLinks: false,
              failOnError: true,
            },
            pages: STATIC_PAGES.map(({ path, outputPath }) => ({
              path,
              prerender: { enabled: true, outputPath },
            })),
          }),
          react(),
          tailwindcss(),
          documentAssets(),
          staticSecurityHeaders(),
          placeholderCheck(),
        ],
  environments: {
    // 画面に含む依存パッケージのライセンスをJSONで出力し、OSSライセンス画面で使う。
    client: { build: { license: { fileName: "licenses.json" } } },
  },
  // Google・GitHubのcallbackに登録したローカルのoriginに合わせる。
  server: { port: 3000, strictPort: true },
  lint: {
    ignorePatterns: [".cloudflare/**"],
    // 画面のアクセシビリティを、HeroUIの標準の対応に加えて静的解析でも確かめる。
    plugins: ["unicorn", "typescript", "oxc", "react", "jsx-a11y"],
    options: { typeAware: true, typeCheck: true },
  },
  // 実装しない古い版の仕様書は、書かれた当時の書式のまま残す。
  fmt: {
    ignorePatterns: [
      "docs/specification/v0.1/**",
      "docs/specification/v0.2/**",
      "docs/specification/v0.4/**",
    ],
  },
  test: {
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
          setupFiles: ["./src/frontend/test/support/setup.ts"],
        },
      },
      {
        // テストと対象の処理をworkerd内で動かし、D1へはsetupFilesでマイグレーションを適用する。
        // 変数は`cloudflare.config.ts`のローカルの値を使い、secretsはテスト用の値をここで渡す。
        plugins: [
          cloudflareTest(async () => ({
            main: "./src/backend/test/support/worker-entry.ts",
            config: true,
            miniflare: {
              bindings: {
                ...TEST_SECRETS,
                TEST_MIGRATIONS: await readD1Migrations({ migrationsDir: D1_MIGRATIONS_DIR }),
              },
              // 上限を超える要求を少ない回数で確かめるため、API共通の回数制限の上限はテストだけ60秒60回にする。
              ratelimits: {
                RATE_LIMITER: { namespace_id: "2000", simple: { limit: 60, period: 60 } },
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
        // `vp build`の出力を、`@cloudflare/test-server`の`createTestServer()`で起動して確かめる。
        test: {
          name: "integration",
          include: ["src/backend/test/integration/**/*.test.ts"],
          environment: "node",
        },
      },
    ],
  },
}));
