import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

/**
 * Astroが作った`site/dist/`を、Basic認証のWorkerと一緒にstagingの配信用へまとめる。
 * プロジェクトの直下で`vp build --config`から使う。
 * @see ./server.ts
 */
export default defineConfig({
  plugins: [cloudflare()],
  publicDir: "site/dist",
});
