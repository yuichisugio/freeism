import { defineConfig } from "vite-plus";

export default defineConfig({
  lint: {
    ignorePatterns: [
      "**/worker-configuration.d.ts",
      "projects/accounts-web-app/dist/**",
      "projects/accounts-web-app/src/frontend/routeTree.gen.ts",
      "projects/markets-web-app/.cloudflare/**",
    ],
    options: {
      typeAware: true,
      typeCheck: true,
    },
    overrides: [
      {
        // 画面のアクセシビリティを、HeroUIの標準の対応に加えて静的解析でも確かめる。
        files: ["projects/points-web-app/**", "projects/markets-web-app/**"],
        plugins: ["react", "jsx-a11y"],
      },
      {
        files: ["projects/accounts-web-app/**"],
        plugins: ["typescript", "react", "vitest"],
        rules: {
          "typescript/no-floating-promises": "error",
        },
      },
    ],
  },
});
