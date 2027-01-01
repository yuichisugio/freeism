import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://contrib.freeism.app",
  trailingSlash: "always",
  i18n: { defaultLocale: "ja", locales: ["ja", "en"] },
});
