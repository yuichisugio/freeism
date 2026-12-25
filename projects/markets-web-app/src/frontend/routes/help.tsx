import { createFileRoute } from "@tanstack/react-router";

import { GuideScreen } from "../components/documents/document-screens.tsx";
import { createDocumentHead } from "../components/documents/document-title.ts";
import en from "../content/help.en.md?raw";
import ja from "../content/help.ja.md?raw";

/** @see ../../../docs/specification/v0.2.1/details/all.ja.md#画面静的ファイルビルド */
export const Route = createFileRoute("/help")({
  ssr: true,
  staticData: { isStaticPage: true },
  head: () =>
    createDocumentHead("help", "Freeism Marketsで困ったときの確かめ方と、問い合わせの窓口です。"),
  component: () => <GuideScreen contents={{ ja, en }} name="help" />,
});
