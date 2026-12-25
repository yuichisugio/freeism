import { bindings, defineConfig, triggers } from "cf/config";

import * as entrypoint from "./src/backend/server.ts" with { type: "cf-worker" };

/**
 * 環境ごとに変わる値。
 * 回数制限の`rateLimitNamespace`は環境ごとに分け、Accountsなど他サービスとも重ねない。
 */
const ENVIRONMENTS = {
  local: {
    workerName: "points-worker",
    origin: "http://localhost:3000",
    databaseId: "00000000-0000-4000-8000-000000000001",
    rateLimitNamespace: "2000",
    traceSamplingRate: 1,
  },
  staging: {
    workerName: "points-worker-staging",
    origin: "https://staging.points.freeism.app",
    databaseId: "c98e365c-01ee-4b2a-b990-38ce3b53ebbc",
    rateLimitNamespace: "2001",
    traceSamplingRate: 1,
  },
  production: {
    workerName: "points-worker-production",
    origin: "https://points.freeism.app",
    databaseId: "06496615-381b-49a4-9a79-31bfd2d34021",
    rateLimitNamespace: "2002",
    traceSamplingRate: 0.05,
  },
};

/** PRプレビューのURLに使う、`workers.dev`のサブドメイン。 */
const PREVIEW_WORKERS_SUBDOMAIN = "kyogoku";

/**
 * Cloudflareの構成。
 * `mode`が`staging`・`production`以外（開発サーバーの`development`とテストの`test`）は、ローカルの値を使う。
 * PRプレビューは、`mode`にかかわらず、画面のURLとCronのほかはstagingと同じ値を使う。
 * @see ./docs/specification/v0.2.1/details/all.ja.md#環境と配信先
 * @see ./docs/specification/v0.2.1/details/all.ja.md#テスト環境の認証とprプレビュー
 */
export default defineConfig(({ mode, isPreview }) => {
  const deployMode = isPreview ? "staging" : mode;
  const appEnv = deployMode === "staging" || deployMode === "production" ? deployMode : "local";
  const environment = ENVIRONMENTS[appEnv];
  const appOrigin = isPreview
    ? `https://points-pr-${process.env.PR_NUMBER}-${environment.workerName}.${PREVIEW_WORKERS_SUBDOMAIN}.workers.dev`
    : environment.origin;
  return {
    worker: {
      name: environment.workerName,
      entrypoint,
      compatibilityDate: "2026-07-12",
      compatibilityFlags: ["nodejs_compat", "global_fetch_strictly_public"],
      workersDev: false,
      previewUrls: appEnv === "staging",
      domains: appEnv === "local" ? [] : [new URL(environment.origin).host],
      // 画面はSPAとし、静的ファイルが無い要求にはWorkerを起動せずindex.htmlを返す。
      assets: {
        notFoundHandling: "single-page-application",
        htmlHandling: "auto-trailing-slash",
        // APIと認証メタデータだけ、Workerを先に実行する。
        // stagingとPRプレビューは、BASIC認証のため静的ファイルの要求もWorkerへ通す。
        runWorkerFirst: appEnv === "staging" ? true : ["/api/*", "/.well-known/*"],
      },
      observability: {
        logs: { enabled: true, headSamplingRate: 1 },
        traces: { enabled: true, headSamplingRate: environment.traceSamplingRate },
      },
      env: {
        ASSETS: bindings.assets(),
        DB: bindings.d1({ id: environment.databaseId }),
        // APIの共通の回数制限（60秒600回）。
        RATE_LIMITER: bindings.rateLimit({
          namespace: environment.rateLimitNamespace,
          simple: { limit: 600, period: 60 },
        }),
        APP_ENV: bindings.text(appEnv),
        APP_ORIGIN: bindings.text(appOrigin),
        ...(appEnv !== "local" && {
          OAUTH_PROXY_PRODUCTION_URL: bindings.text(environment.origin),
        }),
        ...(appEnv === "staging" && {
          PREVIEW_WORKERS_SUBDOMAIN: bindings.text(PREVIEW_WORKERS_SUBDOMAIN),
          BASIC_AUTH_USERNAME: bindings.secret(),
          BASIC_AUTH_PASSWORD: bindings.secret(),
        }),
        BETTER_AUTH_SECRETS: bindings.secret(),
        GOOGLE_CLIENT_ID: bindings.secret(),
        GOOGLE_CLIENT_SECRET: bindings.secret(),
        GITHUB_CLIENT_ID: bindings.secret(),
        GITHUB_CLIENT_SECRET: bindings.secret(),
        ACCOUNTS_KEY_ENCRYPTION_KEY: bindings.secret(),
      },
      // 日次の処理を毎日0:00 UTCに起動する。
      // `cf previews deploy`は、Cronのあるプレビューを受け付けない。
      triggers: isPreview ? [] : [triggers.scheduled({ schedule: "0 0 * * *" })],
    },
  };
});
