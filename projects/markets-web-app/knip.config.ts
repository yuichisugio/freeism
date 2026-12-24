import type { KnipConfig } from "knip";

/**
 * 未使用のファイル・export・依存を検出するKnipの設定。
 * 同じファイル内で使う型は、公開する関数の型などに使うため、未使用のexportとして扱わない。
 * @see ./docs/specification/v0.2.1/details/all.ja.md#開発品質検査テスト
 */
const config: KnipConfig = {
  // TanStack StartとCloudflare Vite plugin、`auth generate`が読み込む入口。
  entry: [
    "src/frontend/{router,start}.{ts,tsx}",
    "src/frontend/routes/**/*.tsx",
    "src/backend/infrastructure/auth/auth-cli.ts",
  ],
  // 導入済みで、まだ使っていない依存。使い始めたら消す。
  ignoreDependencies: [
    "@hookform/resolvers",
    "@playwright/test",
    "@tanstack/react-query",
    "@testing-library/.+",
    "@types/papaparse",
    "lucide-react",
    "papaparse",
    "react-hook-form",
    "react-markdown",
    "wrangler",
  ],
  ignoreExportsUsedInFile: { interface: true, type: true },
};

export default config;
