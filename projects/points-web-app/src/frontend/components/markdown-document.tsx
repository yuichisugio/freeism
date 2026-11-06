import Markdown, { type Components } from "react-markdown";
import { useMemo } from "react";

import { extractSections } from "../content/markdown-sections";

/**
 * 文書のMarkdownを描画する。
 * Markdownの中のHTMLは描画しない。
 * 章へ移動できるよう、h2・h3に言語に共通の見出しのid（出現順の番号）を付ける。
 * 見出しのidは、見出しの行番号から`extractSections()`の章を引いて決める。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#ドキュメントの全文検索
 * @see ../content/markdown-sections.ts
 */
export function MarkdownDocument({ markdown }: Readonly<{ markdown: string }>) {
  const components = useMemo<Components>(() => {
    const idByLine = new Map(extractSections(markdown).map(({ line, id }) => [line, id]));
    return {
      h2: ({ node, children }) => (
        <h2 id={idByLine.get(node?.position?.start.line ?? 0)}>{children}</h2>
      ),
      h3: ({ node, children }) => (
        <h3 id={idByLine.get(node?.position?.start.line ?? 0)}>{children}</h3>
      ),
    };
  }, [markdown]);
  return (
    <div className="document-body">
      <Markdown skipHtml components={components}>
        {markdown}
      </Markdown>
    </div>
  );
}
