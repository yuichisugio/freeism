import { bindings, defineConfig, exports } from "cf/config";

import * as entrypoint from "./src/backend/server.ts" with { type: "cf-worker" };

/**
 * Cloudflareの構成。
 * `mode`ごとに、Worker名・ドメイン・D1・変数を切り替える。
 * @see ./docs/specification/v0.2.1/details/all.ja.md#環境と配信先
 */
const LOCAL_DATABASE_ID = "00000000-0000-4000-8000-000000000001";

export default defineConfig(({ mode }) => {
  const name =
    mode === "production" || mode === "staging" ? `markets-worker-${mode}` : "markets-worker";
  return {
    worker: {
      name,
      entrypoint,
      compatibilityDate: "2026-12-16",
      compatibilityFlags: ["nodejs_compat", "global_fetch_strictly_public"],
      workersDev: false,
      assets: {
        notFoundHandling: "single-page-application",
        htmlHandling: "auto-trailing-slash",
        runWorkerFirst: mode === "staging" ? true : ["/api/*"],
      },
      env: {
        ASSETS: bindings.assets(),
        DB: bindings.d1({ id: LOCAL_DATABASE_ID }),
        AUCTION_ROOMS: bindings.durableObject({ worker: name, exportName: "AuctionRoom" }),
        RATE_LIMITER: bindings.rateLimit({ namespace: "2001", simple: { limit: 600, period: 60 } }),
        OPS_METRICS: bindings.analyticsEngineDataset({ name: "markets_ops_local" }),
        APP_ENV: bindings.text(mode ?? "development"),
      },
      exports: { AuctionRoom: exports.durableObject({ storage: "sqlite" }) },
    },
  };
});
