import { Button } from "@heroui/react";
import { Link, useLocation } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import { type ComponentProps, type ReactNode, useId, useLayoutEffect, useState } from "react";

import {
  DOCUMENT_LAST_UPDATED,
  type DocumentName,
  type LocalizedMarkdown,
} from "../content/documents";
import { SEARCHABLE_PAGES } from "../content/document-search";
import { extractSections } from "../content/markdown-sections";
import { useLanguage } from "../i18n/language";
import { formatMessage, useMessages } from "../i18n/messages";
import { DocsSearch } from "./docs-search";
import { MarkdownDocument } from "./markdown-document";
import { MainContent, PageHeading, PageLayout } from "./page-layout";

/**
 * ドキュメントの1つのページ。
 */
type DocsPageInfo = (typeof SEARCHABLE_PAGES)[number];

/**
 * 利用規約・プライバシーポリシーの画面。
 * 選択中の言語の本文と、UTCの最終更新日を表示する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#文書の更新と公開
 * @see ../routes/terms.test.tsx
 */
export function DocumentPage({
  name,
  title,
  markdown,
}: Readonly<{ name: DocumentName; title: string; markdown: LocalizedMarkdown }>) {
  return (
    <PageLayout title={title} width="narrow" subtitle={<LastUpdated name={name} />}>
      <LocalizedDocument markdown={markdown} />
    </PageLayout>
  );
}

/**
 * ドキュメントの4ページの画面。
 * 本文の左に、全文検索とドキュメントの目次を、画面の高さの中でスクロールするように置き、幅が足りなければ本文の上に並べる。
 * 本文の上では、題と本文が最初の画面に入るよう目次を閉じておき、ボタンで開く。
 * 静的生成のHTMLと最初の描画をそろえるため、配置はCSSの幅の条件だけで切り替える。
 * 目次は、URLが完全に一致するページだけを現在のページとして示し、その下にこのページの章を並べる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#閲覧と言語切替
 * @see ../routes/docs/docs.test.tsx
 */
export function DocsPage({
  page,
  markdown,
  children,
}: Readonly<{
  page: DocsPageInfo["file"];
  markdown: LocalizedMarkdown;
  /** 本文の後に置く内容。 */
  children?: ReactNode;
}>) {
  const messages = useMessages();
  const contentsId = useId();
  const [isContentsOpen, setIsContentsOpen] = useState(false);
  const { title, name } = SEARCHABLE_PAGES.find(({ file }) => file === page)!;
  return (
    <MainContent>
      <div className="grid items-start gap-x-10 gap-y-5 min-[1100px]:grid-cols-[12.5rem_minmax(0,42em)]">
        <div className="flex flex-col gap-3.5 min-[1100px]:sticky min-[1100px]:top-6 min-[1100px]:-m-1 min-[1100px]:max-h-[calc(100dvh-3rem)] min-[1100px]:overflow-y-auto min-[1100px]:p-1 min-[1100px]:in-data-[frame=header]:top-19 min-[1100px]:in-data-[frame=header]:max-h-[calc(100dvh-6rem)]">
          <DocsSearch />
          <Button
            variant="outline"
            fullWidth
            aria-expanded={isContentsOpen}
            aria-controls={contentsId}
            onPress={() => setIsContentsOpen(!isContentsOpen)}
            className="justify-between min-[1100px]:hidden"
          >
            {messages.documents.contents}
            <ChevronDown aria-hidden="true" className={isContentsOpen ? "rotate-180" : ""} />
          </Button>
          <nav
            id={contentsId}
            aria-label={messages.documents.contents}
            className={isContentsOpen ? "" : "max-[1100px]:hidden"}
          >
            <ul className="flex flex-col gap-px">
              {SEARCHABLE_PAGES.map((tocPage) => (
                <li key={tocPage.path}>
                  <ContentsLink to={tocPage.path}>
                    {messages.staticPages[tocPage.title]}
                  </ContentsLink>
                  {tocPage.file === page && (
                    <SectionLinks markdown={markdown} onSelect={() => setIsContentsOpen(false)} />
                  )}
                </li>
              ))}
              <li>
                <ContentsLink to="/licenses">{messages.staticPages.licenses}</ContentsLink>
              </li>
              <li>
                <ContentsLink to="/">{messages.documents.backToHome}</ContentsLink>
              </li>
            </ul>
          </nav>
        </div>
        <article className="min-w-0">
          <PageHeading title={messages.staticPages[title]} subtitle={<LastUpdated name={name} />} />
          <LocalizedDocument markdown={markdown} />
          {children}
        </article>
      </div>
    </MainContent>
  );
}

/**
 * ドキュメントの目次の1件。
 */
function ContentsLink({
  to,
  children,
}: Readonly<{ to: ComponentProps<typeof Link>["to"]; children: string }>) {
  return (
    <Link
      to={to}
      activeOptions={{ exact: true }}
      className="block rounded-3xl px-2.5 py-1.5 text-muted hover:bg-default aria-[current=page]:bg-default-hover aria-[current=page]:font-semibold aria-[current=page]:text-foreground"
    >
      {children}
    </Link>
  );
}

/**
 * 表示中のページの章へのリンク。
 * 言語に共通の見出しのidへのフラグメントとし、ブラウザ標準の移動で、キーボードの次の移動先も章にする。
 */
function SectionLinks({
  markdown,
  onSelect,
}: Readonly<{ markdown: LocalizedMarkdown; onSelect: () => void }>) {
  const messages = useMessages();
  const sections = extractSections(markdown[useLanguage()]).filter(
    ({ id, level }) => id !== undefined && level === 2,
  );
  return (
    <nav aria-label={messages.documents.sections}>
      <ul>
        {sections.map((section) => (
          <li key={section.id}>
            <a
              href={`#${section.id}`}
              onClick={onSelect}
              className="block rounded-3xl py-1.5 pr-2.5 pl-6 text-[13px] text-muted hover:bg-default"
            >
              {section.title}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * 文書の最終更新日。
 */
function LastUpdated({ name }: Readonly<{ name: DocumentName }>) {
  return (
    <p className="text-[13px] text-muted">
      {formatMessage(useMessages().documents.lastUpdated, { date: DOCUMENT_LAST_UPDATED[name] })}
    </p>
  );
}

/**
 * 選択中の言語の本文。
 * 言語を切り替えると章の長さが変わるため、URLの章（`#section-<番号>`）を表示し直し、同じ章を表示する。
 */
function LocalizedDocument({ markdown }: Readonly<{ markdown: LocalizedMarkdown }>) {
  const language = useLanguage();
  const hash = useLocation({ select: (location) => location.hash });
  useLayoutEffect(() => {
    if (hash !== "") document.getElementById(hash)?.scrollIntoView();
  }, [hash, language]);
  return <MarkdownDocument markdown={markdown[language]} />;
}
