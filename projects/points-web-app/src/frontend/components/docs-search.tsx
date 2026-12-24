import { SearchField, Spinner } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import {
  loadSearchDocuments,
  type SearchResult,
  searchDocuments,
} from "../content/document-search";
import { useLanguage } from "../i18n/language";
import { formatMessage, useMessages } from "../i18n/messages";

/**
 * ドキュメントの全文検索。
 * Enterで検索を始め、入力を消すと結果も消す。
 * 検索を始めたときに選択中の言語の本文を遅延読み込みし、ブラウザで見出しと本文を探す。
 * 結果はページ名・章名・本文の抜粋で表示し、選ぶと該当する章へ移る。
 * 結果0件と、本文の遅延読み込みの失敗を区別して表示する。
 * 読み上げ領域には件数の文だけを入れ、結果の一覧はまとめて読み上げない。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#ドキュメントの全文検索
 * @see ../routes/docs/docs.test.tsx
 */
export function DocsSearch() {
  const messages = useMessages();
  const language = useLanguage();
  const [query, setQuery] = useState<string>();
  const documents = useQuery({
    queryKey: ["documents", language],
    queryFn: () => loadSearchDocuments(language),
    enabled: query !== undefined,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const results =
    query === undefined || documents.data === undefined
      ? undefined
      : searchDocuments(documents.data, query);
  return (
    <search className="flex flex-col gap-2">
      <SearchField
        aria-label={messages.documents.searchLabel}
        onSubmit={(text) => setQuery(text.trim() === "" ? undefined : text.trim())}
        onClear={() => setQuery(undefined)}
      >
        <SearchField.Group className="h-10 md:h-9">
          <SearchField.SearchIcon />
          <SearchField.Input placeholder={messages.documents.searchPlaceholder} />
          <SearchField.ClearButton />
        </SearchField.Group>
      </SearchField>
      <output className="block text-[13px] text-muted empty:hidden">
        {results !== undefined &&
          (results.length === 0
            ? messages.documents.searchEmpty
            : formatMessage(messages.documents.searchFound, { count: results.length }))}
      </output>
      {query !== undefined &&
        (documents.isError ? (
          <p role="alert" className="text-danger">
            {messages.documents.searchFailed}
          </p>
        ) : results === undefined ? (
          <Spinner aria-label={messages.loadState.loading} />
        ) : (
          results.length > 0 && <SearchResults results={results} />
        ))}
    </search>
  );
}

/**
 * 全文検索の結果の一覧。
 * 今いる章の結果だけを現在のページとして示す。
 */
function SearchResults({ results }: Readonly<{ results: SearchResult[] }>) {
  const messages = useMessages();
  return (
    <ul aria-label={messages.documents.searchResults} className="divide-y divide-separator">
      {results.map(({ page, sectionId, title, excerpt }) => {
        const pageTitle = messages.staticPages[page.title];
        return (
          <li key={`${page.path}#${sectionId}`} className="py-2">
            <Link
              to={page.path}
              hash={sectionId}
              activeOptions={{ exact: true, includeHash: true }}
              className="text-[13px] font-semibold hover:underline"
            >
              {title === undefined
                ? pageTitle
                : formatMessage(messages.documents.searchResultTitle, {
                    page: pageTitle,
                    section: title,
                  })}
            </Link>
            <p className="text-xs wrap-anywhere text-muted">{excerpt}</p>
          </li>
        );
      })}
    </ul>
  );
}
