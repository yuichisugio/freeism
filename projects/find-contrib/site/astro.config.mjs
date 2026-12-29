import { defineConfig } from "astro/config";

import { deployGate } from "./src/lib/deploy-gate.ts";

/**
 * 順位のデータ（data/）を置くフォルダ。
 * 生成したデータだけを置き、favicon.svgなどの固定のファイルはsrc/assets/に置く。
 * テストは、環境変数で一時フォルダへ差し替える。
 * @see ../src/oss-contributor-ranking/commands/export-site.ts
 */
const publicDir = process.env.RANKING_SITE_PUBLIC_DIR ?? "./public";

export default defineConfig({
  site: "https://contrib.freeism.app",
  publicDir,
  trailingSlash: "always",
  i18n: { defaultLocale: "ja", locales: ["ja", "en"] },
  integrations: [deployGate(process.env.RANKING_SITE_DEPLOY)],
});
