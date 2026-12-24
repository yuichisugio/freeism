import { createFileRoute } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";

import { createDocumentHead, useDocumentTitle } from "../components/documents/document-title.ts";
import licenses from "../content/licenses.json";
import { useMessages } from "../i18n/language.ts";
import { layoutMessages } from "../i18n/messages/layout-messages.ts";

/** @see ../../../docs/specification/v0.2.1/details/all.ja.md#画面静的ファイルビルド */
export const Route = createFileRoute("/licenses")({
  ssr: true,
  staticData: { isStaticPage: true },
  head: () =>
    createDocumentHead(
      "licenses",
      "Freeism Marketsの画面で使っているオープンソースソフトウェアと、そのライセンスです。",
    ),
  component: LicensesScreen,
});

/**
 * 画面で配信するオープンソースソフトウェアの一覧。
 * 行を開くと、ライセンスの原文を表示する。
 * @see ../scripts/generate-licenses.ts
 */
function LicensesScreen() {
  useDocumentTitle("licenses");
  return (
    <div className="max-w-190">
      <h1>{useMessages(layoutMessages).licenses}</h1>
      <ul className="divide-separator border-separator mt-5 divide-y border-y">
        {licenses.map(({ name, version, license, text }) => (
          <li key={`${name}@${version}`}>
            <details className="group">
              <summary className="hover:bg-surface-secondary flex cursor-pointer list-none items-center gap-3 px-2 py-2.5 [&::-webkit-details-marker]:hidden">
                <span className="min-w-0 font-semibold wrap-anywhere">{name}</span>
                <span className="text-muted text-[13px]">{version}</span>
                <span className="text-muted ml-auto text-[13px]">{license}</span>
                <ChevronDown
                  aria-hidden="true"
                  className="shrink-0 group-open:rotate-180"
                  size={16}
                />
              </summary>
              <p
                className="bg-surface-secondary mb-3 rounded-xl p-3.5 text-[13px] whitespace-pre-wrap wrap-anywhere"
                lang="en"
              >
                {text}
              </p>
            </details>
          </li>
        ))}
      </ul>
    </div>
  );
}
