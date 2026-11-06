import type { Language } from "../i18n/language";
import type { Messages } from "../i18n/messages";
import type { DocumentName } from "./documents";
import { extractSections, toPlainText } from "./markdown-sections";

/**
 * 全文検索の対象のページ。
 * `file`は`content/docs/`のファイル名、`path`は画面のURL、`title`はページ名の辞書のキー、`name`は最終更新日の文書名とする。
 */
export const SEARCHABLE_PAGES = [
  { file: "index", path: "/docs", title: "docs", name: "docsIndex" },
  { file: "concept", path: "/docs/concept", title: "docsConcept", name: "docsConcept" },
  { file: "usage", path: "/docs/usage", title: "docsUsage", name: "docsUsage" },
  { file: "api", path: "/docs/api", title: "docsApi", name: "docsApi" },
] as const satisfies readonly {
  file: string;
  path: string;
  title: keyof Messages["staticPages"];
  name: DocumentName;
}[];

/**
 * ドキュメントの本文を遅延読み込みする関数。
 * キーは`./docs/usage.ja.md`のようなファイルの場所とする。
 * @see https://vite.dev/guide/features#glob-import
 */
const DOCUMENT_LOADERS = import.meta.glob<string>("./docs/*.md", {
  query: "?raw",
  import: "default",
});

/**
 * 検索の対象の1つの章。
 * 最初の見出しの前の本文は、`sectionId`と`title`を持たない。
 */
export interface SearchSection {
  page: (typeof SEARCHABLE_PAGES)[number];
  sectionId: string | undefined;
  title: string | undefined;
  /** Markdownの記号を外した本文。 */
  text: string;
}

/**
 * 検索結果の1件。
 */
export interface SearchResult extends SearchSection {
  excerpt: string;
}

/**
 * 抜粋に含める、一致した語の前の文字数。
 */
const EXCERPT_BEFORE = 30;

/**
 * 抜粋に含める、一致した語の後の文字数。
 */
const EXCERPT_AFTER = 90;

// --------------------------------------------------

/**
 * 選択中の言語の4ページの本文を遅延読み込みし、章に分ける。
 * 読み込みに失敗した場合は例外を投げ、検索データの取得失敗として表示する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#ドキュメントの全文検索
 * @see ../routes/docs/docs.test.tsx
 */
export async function loadSearchDocuments(language: Language): Promise<SearchSection[]> {
  const pages = await Promise.all(
    SEARCHABLE_PAGES.map(async (page) => {
      const load = DOCUMENT_LOADERS[`./docs/${page.file}.${language}.md`];
      if (load === undefined) throw new Error(`Document ${page.file}.${language}.md is not found`);
      return extractSections(await load()).map(({ id, title, text }): SearchSection => ({
        page,
        sectionId: id,
        title,
        text: toPlainText(text),
      }));
    }),
  );
  return pages.flat();
}

/**
 * 見出しか本文に、空白で区切った全ての語を含む章を、ページと章の順に返す。
 * 大文字と小文字は区別しない。
 * 抜粋は、本文で最初の語が現れる前後とし、本文になければ本文の先頭とする。
 * @see ../routes/docs/docs.test.tsx
 */
export function searchDocuments(sections: SearchSection[], query: string): SearchResult[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  return sections
    .filter(({ title, text }) => {
      const haystack = `${title ?? ""} ${text}`.toLowerCase();
      return terms.every((term) => haystack.includes(term));
    })
    .map((section) => ({ ...section, excerpt: excerptOf(section.text, terms[0]!) }));
}

/**
 * 本文から、語の前後を切り出した抜粋を作る。
 */
function excerptOf(text: string, term: string): string {
  const index = Math.max(text.toLowerCase().indexOf(term), 0);
  const start = Math.max(index - EXCERPT_BEFORE, 0);
  const end = Math.min(index + term.length + EXCERPT_AFTER, text.length);
  return `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}
