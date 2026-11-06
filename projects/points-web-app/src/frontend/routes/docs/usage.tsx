import { createFileRoute } from "@tanstack/react-router";

import usageEn from "../../content/docs/usage.en.md?raw";
import usageJa from "../../content/docs/usage.ja.md?raw";
import { DocsPage } from "../../components/document-page";

// ビルド時に静的生成するため、サーバーで描画する。
export const Route = createFileRoute("/docs/usage")({
  ssr: true,
  component: DocsUsagePage,
});

/**
 * 一般利用者・管理者の操作を説明する画面。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ページと掲載内容
 * @see ./docs.test.tsx
 */
function DocsUsagePage() {
  return <DocsPage page="usage" markdown={{ ja: usageJa, en: usageEn }} />;
}
