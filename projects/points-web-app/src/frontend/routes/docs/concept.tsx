import { createFileRoute } from "@tanstack/react-router";

import conceptEn from "../../content/docs/concept.en.md?raw";
import conceptJa from "../../content/docs/concept.ja.md?raw";
import { DocsPage } from "../../components/document-page";

// ビルド時に静的生成するため、サーバーで描画する。
export const Route = createFileRoute("/docs/concept")({
  ssr: true,
  component: DocsConceptPage,
});

/**
 * 無料主義の考え方とPointsの役割を説明する画面。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ページと掲載内容
 * @see ./docs.test.tsx
 */
function DocsConceptPage() {
  return <DocsPage page="concept" markdown={{ ja: conceptJa, en: conceptEn }} />;
}
