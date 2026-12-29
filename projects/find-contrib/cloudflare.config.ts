import { bindings, defineConfig } from "cf/config";

import * as entrypoint from "./site/staging/server.ts" with { type: "cf-worker" };

/** 環境ごとに変わる値。 */
const ENVIRONMENTS = {
  staging: { workerName: "contrib-web-app-staging", domain: "staging.contrib.freeism.app" },
  production: { workerName: "contrib-web-app-production", domain: "contrib.freeism.app" },
};

/**
 * Cloudflareの構成。
 * ビルド済みの`site/dist/`を静的ファイルとして配信する。
 * stagingだけは、静的ファイルを返す前にWorkerでBasic認証を確認する。
 * @see ./src/oss-contributor-ranking/document.md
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
        htmlHandling: "auto-trailing-slash",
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
