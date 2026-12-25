import { createFileRoute } from "@tanstack/react-router";

import privacyEn from "../content/privacy.en.md?raw";
import privacyJa from "../content/privacy.ja.md?raw";
import { DocumentPage } from "../components/document-page";
import { useMessages } from "../i18n/messages";

// ビルド時に静的生成するため、サーバーで描画する。
export const Route = createFileRoute("/privacy")({
  ssr: true,
  component: PrivacyPage,
});

/**
 * プライバシーポリシーの画面。
 * 日本語を正本、英語を参照翻訳とし、本文は`content/`の日英のMarkdownで管理する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#プライバシーポリシー
 * @see ./terms.test.tsx
 */
function PrivacyPage() {
  const messages = useMessages();
  return (
    <DocumentPage
      name="privacy"
      title={messages.staticPages.privacy}
      markdown={{ ja: privacyJa, en: privacyEn }}
    />
  );
}
