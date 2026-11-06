import { createFileRoute } from "@tanstack/react-router";

import indexEn from "../../content/docs/index.en.md?raw";
import indexJa from "../../content/docs/index.ja.md?raw";
import { DocsPage } from "../../components/document-page";

// ビルド時に静的生成するため、サーバーで描画する。
export const Route = createFileRoute("/docs/")({
  ssr: true,
  component: DocsIndexPage,
});

/**
 * ドキュメントの目次と概要の画面。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ページと掲載内容
 * @see ./docs.test.tsx
 */
function DocsIndexPage() {
  return <DocsPage page="index" markdown={{ ja: indexJa, en: indexEn }} />;
}
