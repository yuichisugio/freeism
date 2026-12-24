import { createFileRoute } from "@tanstack/react-router";

import { LegalScreen } from "../components/documents/document-screens.tsx";
import { createDocumentHead } from "../components/documents/document-title.ts";
import en from "../content/privacy.en.md?raw";
import ja from "../content/privacy.ja.md?raw";

/** @see ../../../docs/specification/v0.2.1/details/all.ja.md#プライバシーポリシー */
export const Route = createFileRoute("/privacy")({
  ssr: true,
  staticData: { isStaticPage: true },
  head: () =>
    createDocumentHead("privacy", "Freeism Marketsが、利用者の情報をどのように扱うかの説明です。"),
  component: () => <LegalScreen contents={{ ja, en }} name="privacy" />,
});
