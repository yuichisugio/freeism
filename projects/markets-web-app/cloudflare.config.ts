import { bindings, defineConfig, exports, triggers } from "cf/config";

import * as entrypoint from "./src/backend/server.ts" with { type: "cf-worker" };

/**
 * 運営者がまだ決めていない値。
 * D1の用意と、PointsとAccountsへのOAuthクライアントの登録の後に、実際の値へ替える。
 */
const UNSET = "UNSET";

/**
 * 環境ごとに変わる値。
 */
const ENVIRONMENTS = {
  development: {
    workerName: "markets-worker",
    origin: "http://localhost:3001",
    databaseId: "00000000-0000-4000-8000-000000000001",
    rateLimitNamespace: "2101",
    opsMetricsDataset: "markets_ops_local",
    traceSamplingRate: 0,
    pointsProviders: [
      {
        id: "local",
        displayName: "Points (local)",
        origin: "http://localhost:3000",
        resource: "http://localhost:3000/api/v1",
        clientId: UNSET,
        acceptsNewAuctions: true,
      },
    ],
    accountsOrigin: "http://localhost:3002",
    accountsClientId: UNSET,
  },
  staging: {
    workerName: "markets-worker-staging",
    origin: "https://staging.markets.freeism.app",
    databaseId: "708f3da0-aada-48e9-b280-4ae77604c271",
    rateLimitNamespace: "2102",
    opsMetricsDataset: "markets_ops_staging",
    traceSamplingRate: 1,
    pointsProviders: [
      {
        id: "freeism",
        displayName: "Freeism Points (staging)",
        origin: "https://staging.points.freeism.app",
        resource: "https://staging.points.freeism.app/api/v1",
        clientId: "TBzbDAgeLMWViEGlXGuRWwpdcnEpplua",
        acceptsNewAuctions: true,
      },
    ],
    accountsOrigin: "https://staging.accounts.freeism.app",
    accountsClientId: "zEGyYBnxgOEVqZKmnhvpBbgsOWYBqdRB",
  },
  production: {
    workerName: "markets-worker-production",
    origin: "https://markets.freeism.app",
    databaseId: "591f3dcc-9723-43c5-8501-1aa97188ca2c",
    rateLimitNamespace: "2103",
    opsMetricsDataset: "markets_ops_production",
    traceSamplingRate: 0.05,
    pointsProviders: [
      {
        id: "freeism",
        displayName: "Freeism Points",
        origin: "https://points.freeism.app",
        resource: "https://points.freeism.app/api/v1",
        clientId: "YgIOxuhgEcypOQteTKElQlZWdCLLSCfN",
        acceptsNewAuctions: true,
      },
    ],
    accountsOrigin: "https://accounts.freeism.app",
    accountsClientId: "auWgWGDhQUhwIOCeGveDXMYARzgBpzYI",
  },
};

/** PRプレビューのURLに使う、`workers.dev`のサブドメイン。 */
const PREVIEW_WORKERS_SUBDOMAIN = "kyogoku";

/**
 * Cloudflareの構成。
 * テストの`mode`（`test`）は、ローカルと同じ値を使う。
 * PRプレビューは、`mode`にかかわらず、画面のURLとCronのほかはstagingと同じ値を使う。
 * @see ./docs/specification/v0.2.1/details/all.ja.md#環境と配信先
 * @see ./docs/specification/v0.2.1/details/all.ja.md#テスト環境の認証とprプレビュー
 */
export default defineConfig(({ mode, isPreview }) => {
  const deployMode = isPreview ? "staging" : mode;
  const appEnv =
    deployMode === "staging" || deployMode === "production" ? deployMode : "development";
  const environment = ENVIRONMENTS[appEnv];
  const appOrigin = isPreview
    ? `https://markets-pr-${process.env.PR_NUMBER}-${environment.workerName}.${PREVIEW_WORKERS_SUBDOMAIN}.workers.dev`
    : environment.origin;
  return {
    accountId: "dae977d0e751523439a12e1d77628170",
    worker: {
      name: environment.workerName,
      entrypoint,
      compatibilityDate: "2026-12-16",
      compatibilityFlags: ["nodejs_compat", "global_fetch_strictly_public"],
      workersDev: false,
      previewUrls: appEnv === "staging",
      domains: appEnv === "development" ? [] : [new URL(environment.origin).host],
      assets: {
        notFoundHandling: "single-page-application",
        htmlHandling: "auto-trailing-slash",
        // stagingは、静的ファイルを返す前にBASIC認証を確認する。
        runWorkerFirst: appEnv === "staging" ? true : ["/api/*"],
      },
      observability: {
        redactQueryString: true,
        logs: { enabled: true, headSamplingRate: 1 },
        traces: { enabled: true, headSamplingRate: environment.traceSamplingRate },
      },
      env: {
        ASSETS: bindings.assets(),
        DB: bindings.d1({ id: environment.databaseId }),
        // `worker`で名指しするため、PRプレビューからも、stagingの`AuctionRoom`につながる。
        AUCTION_ROOMS: bindings.durableObject({
          worker: environment.workerName,
          exportName: "AuctionRoom",
        }),
        RATE_LIMITER: bindings.rateLimit({
          namespace: environment.rateLimitNamespace,
          simple: { limit: 600, period: 60 },
        }),
        OPS_METRICS: bindings.analyticsEngineDataset({ name: environment.opsMetricsDataset }),
        APP_ENV: bindings.text(appEnv),
        APP_ORIGIN: bindings.text(appOrigin),
        APP_HOST: bindings.text(new URL(appOrigin).host),
        OAUTH_PROXY_PRODUCTION_URL: bindings.text(environment.origin),
        POINTS_PROVIDERS: bindings.json(environment.pointsProviders),
        ACCOUNTS_ORIGIN: bindings.text(environment.accountsOrigin),
        ACCOUNTS_CLIENT_ID: bindings.text(environment.accountsClientId),
        // stagingとPRプレビューだけが、PRプレビューのoriginを許可し、画面にBASIC認証を求める。
        ...(appEnv === "staging" && {
          PREVIEW_WORKERS_SUBDOMAIN: bindings.text(PREVIEW_WORKERS_SUBDOMAIN),
          BASIC_AUTH_USERNAME: bindings.secret(),
          BASIC_AUTH_PASSWORD: bindings.secret(),
        }),
        BETTER_AUTH_SECRETS: bindings.secret(),
        POINTS_PROVIDER_KEYS: bindings.secret(),
        ACCOUNTS_PROVIDER_KEYS: bindings.secret(),
        CLAIM_TOKEN_HMAC_KEY: bindings.secret(),
        GOOGLE_CLIENT_ID: bindings.secret(),
        GOOGLE_CLIENT_SECRET: bindings.secret(),
        GITHUB_CLIENT_ID: bindings.secret(),
        GITHUB_CLIENT_SECRET: bindings.secret(),
      },
      exports: { AuctionRoom: exports.durableObject({ storage: "sqlite" }) },
      // 通知を取りこぼしたAuctionRoomを起こし、期限の切れた記録を消す。
      // `cf previews deploy`は、Cronのあるプレビューを受け付けない。
      triggers: isPreview ? [] : [triggers.scheduled({ schedule: "*/5 * * * *" })],
    },
  };
});
