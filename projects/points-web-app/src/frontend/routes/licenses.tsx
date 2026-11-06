import { createFileRoute } from "@tanstack/react-router";

import { PageLayout } from "../components/page-layout";
import { useMessages } from "../i18n/messages";

// ビルド時に静的生成するため、サーバーで描画する。
export const Route = createFileRoute("/licenses")({
  ssr: true,
  component: LicensesPage,
});

/**
 * OSSライセンスの画面。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#画面静的ファイルビルド
 */
function LicensesPage() {
  const messages = useMessages();
  return <PageLayout title={messages.staticPages.licenses} />;
}
