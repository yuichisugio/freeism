import { Link, useLocation } from "@tanstack/react-router";
import { type ReactNode, useLayoutEffect } from "react";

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
import { PageLayout } from "./page-layout";

/**
 * ドキュメントの1つのページ。
 */
type DocsPageInfo = (typeof SEARCHABLE_PAGES)[number];

/**
 * 利用規約・プライバシーポリシーなど、日英のMarkdownの本文を表示する画面。
 * 選択中の言語の本文と、UTCの最終更新日を表示する。
 * 言語を切り替えると章の長さが変わるため、URLの章（`#section-<番号>`）を表示し直し、同じ章を表示する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#文書の更新と公開
 * @see ../routes/terms.test.tsx
 */
export function DocumentPage({
  name,
  title,
  markdown,
  beforeBody,
  children,
}: Readonly<{
  name: DocumentName;
  title: string;
  markdown: LocalizedMarkdown;
  /** 本文の前に置く、目次や検索などの部品。 */
  beforeBody?: ReactNode;
  /** 本文の後に置く内容。 */
  children?: ReactNode;
}>) {
  const messages = useMessages();
  const language = useLanguage();
  const hash = useLocation({ select: (location) => location.hash });
  useLayoutEffect(() => {
    if (hash !== "") document.getElementById(hash)?.scrollIntoView();
  }, [hash, language]);
  return (
    <PageLayout title={title}>
      <p className="mt-1 text-sm text-muted">
        {formatMessage(messages.documents.lastUpdated, { date: DOCUMENT_LAST_UPDATED[name] })}
      </p>
      {beforeBody}
      <MarkdownDocument markdown={markdown[language]} />
      {children}
    </PageLayout>
  );
}

/**
 * ドキュメントの4ページの画面。
 * 本文の前に、全文検索・ドキュメントの目次・ホームへ戻る導線・このページの章へのリンクを置く。
 * 目次は、URLが完全に一致するページだけを現在のページとして示す。
 * 章へのリンクは、言語に共通の見出しのidへのフラグメントとし、ブラウザ標準の移動で、キーボードの次の移動先も章にする。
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
  children?: ReactNode;
}>) {
  const messages = useMessages();
  const language = useLanguage();
  const { title, name } = SEARCHABLE_PAGES.find(({ file }) => file === page)!;
  const sections = extractSections(markdown[language]).filter(({ id }) => id !== undefined);
  return (
    <DocumentPage
      name={name}
      title={messages.staticPages[title]}
      markdown={markdown}
      beforeBody={
        <>
          <DocsSearch />
          <nav aria-label={messages.documents.contents} className="mt-4">
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {SEARCHABLE_PAGES.map((tocPage) => (
                <li key={tocPage.path}>
                  <Link to={tocPage.path} activeOptions={{ exact: true }} className="underline">
                    {messages.staticPages[tocPage.title]}
                  </Link>
                </li>
              ))}
              <li>
                <Link to="/licenses" activeOptions={{ exact: true }} className="underline">
                  {messages.staticPages.licenses}
                </Link>
              </li>
              <li>
                <Link to="/" activeOptions={{ exact: true }} className="underline">
                  {messages.documents.backToHome}
                </Link>
              </li>
            </ul>
          </nav>
          {sections.length > 0 && (
            <nav aria-label={messages.documents.sections} className="mt-4">
              <ul className="space-y-1">
                {sections.map((section) => (
                  <li key={section.id} className={section.level === 3 ? "pl-4" : undefined}>
                    <a href={`#${section.id}`} className="underline">
                      {section.title}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </>
      }
    >
      {children}
    </DocumentPage>
  );
}
