import { bindings, defineConfig } from "cf/config";

import * as entrypoint from "./staging/server.ts" with { type: "cf-worker" };

/** 環境ごとに変わる値。 */
const ENVIRONMENTS = {
  staging: { workerName: "docs-web-app-staging", domain: "staging.docs.freeism.app" },
  production: { workerName: "docs-web-app-production", domain: "docs.freeism.app" },
};

/**
 * Cloudflareの構成。
 * ビルド済みの`dist/`を静的ファイルとして配信する。
 * stagingだけは、静的ファイルを返す前にWorkerでBasic認証を確認する。
 */
export default defineConfig(({ mode }) => {
  if (mode !== "staging" && mode !== "production") {
    throw new Error("Specify --mode staging or --mode production");
  }
  const { workerName, domain } = ENVIRONMENTS[mode];
  return {
    worker: {
      name: workerName,
      compatibilityDate: "2026-07-15",
      workersDev: false,
      previewUrls: false,
      domains: [domain],
      assets: {
        notFoundHandling: "404-page",
        htmlHandling: "drop-trailing-slash",
        ...(mode === "staging" && { runWorkerFirst: true }),
      },
      ...(mode === "staging" && {
        entrypoint,
        env: {
          ASSETS: bindings.assets(),
          BASIC_AUTH_USERNAME: bindings.secret(),
          BASIC_AUTH_PASSWORD: bindings.secret(),
        },
      }),
    },
  };
});
