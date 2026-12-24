import { createFileRoute } from "@tanstack/react-router";

import { GuideScreen } from "../components/documents/document-screens.tsx";
import { createDocumentHead } from "../components/documents/document-title.ts";
import en from "../content/docs.en.md?raw";
import ja from "../content/docs.ja.md?raw";

/** @see ../../../docs/specification/v0.2.1/details/all.ja.md#画面静的ファイルビルド */
export const Route = createFileRoute("/docs")({
  ssr: true,
  staticData: { isStaticPage: true },
  head: () =>
    createDocumentHead("docs", "Freeism Marketsでの出品・入札・精算・受け渡しの方法です。"),
  component: () => <GuideScreen contents={{ ja, en }} name="docs" />,
});
