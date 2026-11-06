import { createFileRoute } from "@tanstack/react-router";

import { PageLayout } from "../components/page-layout";
import { useMessages } from "../i18n/messages";

// ビルド時に静的生成するため、サーバーで描画する。
export const Route = createFileRoute("/privacy")({
  ssr: true,
  component: PrivacyPage,
});

/**
 * プライバシーポリシーの画面。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#画面静的ファイルビルド
 */
function PrivacyPage() {
  const messages = useMessages();
  return <PageLayout title={messages.staticPages.privacy} />;
}
