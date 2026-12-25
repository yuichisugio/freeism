import { createFileRoute } from "@tanstack/react-router";

import termsEn from "../content/terms.en.md?raw";
import termsJa from "../content/terms.ja.md?raw";
import { DocumentPage } from "../components/document-page";
import { useMessages } from "../i18n/messages";

// ビルド時に静的生成するため、サーバーで描画する。
export const Route = createFileRoute("/terms")({
  ssr: true,
  component: TermsPage,
});

/**
 * 利用規約の画面。
 * 日本語を正本、英語を参照翻訳とし、本文は`content/`の日英のMarkdownで管理する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#利用規約
 * @see ./terms.test.tsx
 */
function TermsPage() {
  const messages = useMessages();
  return (
    <DocumentPage
      name="terms"
      title={messages.staticPages.terms}
      markdown={{ ja: termsJa, en: termsEn }}
    />
  );
}
