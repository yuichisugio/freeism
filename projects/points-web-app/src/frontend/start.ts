import { createStart } from "@tanstack/react-start";

/**
 * TanStack Startの設定。
 * 画面はブラウザで描画するため、経路を既定でサーバーで描画しない。
 * 静的生成するページの経路だけ`ssr: true`とし、本文を含むHTMLを出力する。
 * @see https://tanstack.com/start/latest/docs/framework/react/guide/selective-ssr
 * @see ../../docs/specification/v0.2.1/details/all.ja.md#画面静的ファイルビルド
 */
export const startInstance = createStart(() => ({ defaultSsr: false }));
