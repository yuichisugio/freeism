import { defineConfig } from "cf/config";

/** 環境ごとに変わる値。 */
const ENVIRONMENTS = {
  staging: { workerName: "docs-web-app-staging", domain: "staging.docs.freeism.app" },
  production: { workerName: "docs-web-app-production", domain: "docs.freeism.app" },
};

/**
 * Cloudflareの構成。
 * ビルド済みの`dist/`を静的ファイルとして配信する。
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
      assets: { notFoundHandling: "404-page", htmlHandling: "auto-trailing-slash" },
    },
  };
});
