import { bindings, defineConfig, exports } from "cf/config";

import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

/**
 * 環境ごとに変わる値。
 * レート制限のnamespaceは、bindingと環境ごとに分ける。
 */
const ENVIRONMENTS = {
  development: {
    workerName: "accounts-worker",
    appEnv: "local",
    origin: "http://localhost:5173",
    databaseId: "00000000-0000-4000-8000-000000000001",
    urlVerificationRateLimitNamespace: "1000",
    resourceApiRateLimitNamespace: "1010",
  },
  staging: {
    workerName: "accounts-worker-staging",
    appEnv: "staging",
    origin: "https://staging.accounts.freeism.app",
    databaseId: "c2c5232a-14d9-4955-8073-6f86dec24a27",
    urlVerificationRateLimitNamespace: "1001",
    resourceApiRateLimitNamespace: "1011",
  },
  production: {
    workerName: "accounts-worker-production",
    appEnv: "production",
    origin: "https://accounts.freeism.app",
    databaseId: "e9a7937a-85fb-44ec-bc19-d746972522a8",
    urlVerificationRateLimitNamespace: "1002",
    resourceApiRateLimitNamespace: "1012",
  },
} as const;

/**
 * Cloudflareの構成。
 * `--mode`で`staging`か`production`を指定し、それ以外（開発・テスト）はローカルの値を使う。
 * Workerの圧縮とソースマップの生成は、`vite.config.ts`のbuild設定で行う。
 * @see ./docs/implementation-plan/v0.1.md
 */
export default defineConfig(({ mode }) => {
  const isStaging = mode === "staging";
  const isDeployed = isStaging || mode === "production";
  const environment = ENVIRONMENTS[isDeployed ? mode : "development"];
  return {
    worker: {
      name: environment.workerName,
      entrypoint,
      compatibilityDate: "2026-09-21",
      compatibilityFlags: ["nodejs_compat", "global_fetch_strictly_public"],
      placement: { mode: "smart" },
      workersDev: false,
      // PRのPreviewは、staging WorkerのVersion URLで配信する。
      previewUrls: isStaging,
      domains: isDeployed ? [new URL(environment.origin).host] : [],
      // アプリケーションが出力するログだけを記録し、要求URLを含むinvocation logsは記録しない。
      observability: {
        logs: { enabled: true, headSamplingRate: 1, invocationLogs: false },
      },
      // Workers Cacheは公開プロフィール専用のエントリーポイントだけに適用し、API・認証・画面の入口はキャッシュしない。
      cache: { enabled: true },
      exports: {
        default: exports.worker({ cache: { enabled: false } }),
        PublicProfileEntrypoint: exports.worker({ cache: { enabled: true } }),
      },
      // 事前生成した画面はassetsから配信し、API・認証・公開プロフィールのパスと、assetsに無いパスはWorkerで処理する。
      // assetsから直接返す応答には、Workerと同じセキュリティヘッダーをpublic/_headersで付ける。
      // stagingとPreviewは静的ファイルもWorkerへ通し、画面へBasic認証を適用する。
      assets: {
        runWorkerFirst: isStaging ? true : ["/api/*", "/.well-known/*", "/profiles/*", "/healthz"],
      },
      env: {
        ASSETS: bindings.assets(),
        DB: bindings.d1({ id: environment.databaseId }),
        // 「保存して検証する」の要求を、AccountsユーザーIDをキーに、外部ページの取得とDNS照会の前で制限する。
        // 上限は運用設定値で、Workers Rate Limitingの期間は10秒か60秒から選ぶ。
        URL_VERIFICATION_RATE_LIMITER: bindings.rateLimit({
          namespace: environment.urlVerificationRateLimitNamespace,
          simple: { limit: 10, period: 60 },
        }),
        // 一覧取得・照合の資源APIの要求を、認証済みのClient IDをキーに制限する。
        RESOURCE_API_RATE_LIMITER: bindings.rateLimit({
          namespace: environment.resourceApiRateLimitNamespace,
          simple: { limit: 600, period: 60 },
        }),
        APP_ENV: bindings.text(environment.appEnv),
        ACCOUNTS_ORIGIN: bindings.text(environment.origin),
        ...(isStaging && {
          // Previewのhostだけに一致させる。先頭の*はPreviewごとの接頭辞。
          PREVIEW_HOST_PATTERN: bindings.text(`*-${environment.workerName}.kyogoku.workers.dev`),
          BASIC_AUTH_USERNAME: bindings.secret(),
          BASIC_AUTH_PASSWORD: bindings.secret(),
        }),
        // 認証の秘密値。ローカルは.env.local、デプロイ先はWorkerのsecretへ登録する。
        BETTER_AUTH_SECRETS: bindings.secret(),
        GOOGLE_CLIENT_ID: bindings.secret(),
        GOOGLE_CLIENT_SECRET: bindings.secret(),
        GITHUB_CLIENT_ID: bindings.secret(),
        GITHUB_CLIENT_SECRET: bindings.secret(),
        ORCID_CLIENT_ID: bindings.secret(),
        ORCID_CLIENT_SECRET: bindings.secret(),
      },
    },
  };
});
