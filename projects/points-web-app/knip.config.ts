import type { KnipConfig } from "knip";

/**
 * 未使用のファイル・export・依存を検出するKnipの設定。
 * 入口・設定ファイルは、Vite・Vitest・TanStack Routerなどの標準のプラグインが読み取る。
 * 同じファイル内で使う型は、公開する関数の型などに使うため、未使用のexportとして扱わない。
 * @see https://knip.dev/reference/configuration
 * @see ./docs/specification/v0.2.1/details/all.ja.md#開発品質検査テスト
 */
const config: KnipConfig = {
  // 認証スキーマの生成コマンド（`auth generate --config`）が読み込む入口。
  entry: ["src/backend/infrastructure/auth/auth-cli.ts"],
  ignoreExportsUsedInFile: { interface: true, type: true },
  ignoreDependencies: [
    // 仕様書に記載したコマンドから`pnpm exec`で実行するCLI。
    "auth",
    // 画面の実装で使う予定の依存。使い始めたら、この一覧から外す。
    "@better-auth/i18n",
    "@hookform/resolvers",
    "@testing-library/user-event",
    "lucide-react",
    "react-hook-form",
    "react-markdown",
  ],
};

export default config;
