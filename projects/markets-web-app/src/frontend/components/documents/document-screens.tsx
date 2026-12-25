import { ChevronDown, List } from "lucide-react";

import { type Language, useLanguage, useMessages } from "../../i18n/language.ts";
import { documentMessages } from "../../i18n/messages/document-messages.ts";
import { DocumentBody, listChapters } from "./document-body.tsx";
import { type DocumentName, useDocumentTitle } from "./document-title.ts";

interface DocumentScreenProps {
  name: DocumentName;
  /** 日英の本文。 */
  contents: Record<Language, string>;
}

/** 利用規約とプライバシーポリシー。見出しのすぐ下に、最終更新日と正本の言語を置く。 */
export function LegalScreen({ name, contents }: DocumentScreenProps) {
  useDocumentTitle(name);
  return (
    <DocumentBody
      className="max-w-[42em] [&>h1+p]:text-muted [&>h1+p]:text-[13px]"
      markdown={contents[useLanguage()]}
    />
  );
}

/** ドキュメントとヘルプ。広い幅では目次を左に固定し、狭い幅では開閉できるようにする。 */
export function GuideScreen({ name, contents }: DocumentScreenProps) {
  useDocumentTitle(name);
  const messages = useMessages(documentMessages);
  const markdown = contents[useLanguage()];
  return (
    <div className="grid items-start gap-5 min-[1101px]:grid-cols-[200px_minmax(0,42em)] min-[1101px]:gap-10">
      <nav aria-label={messages.contents} className="min-[1101px]:sticky min-[1101px]:top-20">
        <details className="group min-[1101px]:details-content:[content-visibility:visible]">
          <summary className="bg-surface-secondary flex cursor-pointer list-none items-center gap-2 rounded-xl px-3 py-2.5 min-[1101px]:hidden [&::-webkit-details-marker]:hidden">
            <List aria-hidden="true" size={16} />
            {messages.contents}
            <ChevronDown aria-hidden="true" className="ml-auto group-open:rotate-180" size={16} />
          </summary>
          <ul className="max-[1100px]:mt-1">
            {listChapters(markdown).map(({ title, id }) => (
              <li key={id}>
                <a
                  className="text-muted hover:bg-default hover:text-foreground block rounded-lg px-3 py-1.5"
                  href={`#${id}`}
                >
                  {title}
                </a>
              </li>
            ))}
          </ul>
        </details>
      </nav>
      <DocumentBody markdown={markdown} />
    </div>
  );
}
