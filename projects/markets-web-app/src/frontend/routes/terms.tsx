import { createFileRoute } from "@tanstack/react-router";

import { LegalScreen } from "../components/documents/document-screens.tsx";
import { createDocumentHead } from "../components/documents/document-title.ts";
import en from "../content/terms.en.md?raw";
import ja from "../content/terms.ja.md?raw";

/** @see ../../../docs/specification/v0.2.1/details/all.ja.md#利用規約 */
export const Route = createFileRoute("/terms")({
  ssr: true,
  staticData: { isStaticPage: true },
  head: () => createDocumentHead("terms", "Freeism Marketsの利用条件です。"),
  component: () => <LegalScreen contents={{ ja, en }} name="terms" />,
});
