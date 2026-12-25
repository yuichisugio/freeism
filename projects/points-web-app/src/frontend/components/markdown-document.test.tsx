import { render } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { extractSections } from "../content/markdown-sections";
import { MarkdownDocument } from "./markdown-document";

/**
 * `content/`の日英のMarkdownの本文。
 * キーは`../content/terms.ja.md`のようなファイルの場所とする。
 */
const DOCUMENTS = import.meta.glob<string>("../content/**/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

/**
 * 文書のMarkdownの描画を確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#ドキュメントの全文検索
 * @see ./markdown-document.tsx
 */
describe("文書のMarkdownの描画", () => {
  it.each(Object.keys(DOCUMENTS))(
    "%sの描画した全ての見出しに、章の並びと同じidを付ける",
    (path) => {
      const markdown = DOCUMENTS[path]!;
      const { container } = render(<MarkdownDocument markdown={markdown} />);

      expect(
        [...container.querySelectorAll("h2, h3")].map((heading) => [
          heading.id,
          heading.textContent,
        ]),
      ).toEqual(extractSections(markdown).flatMap(({ id, title }) => (id ? [[id, title]] : [])));
    },
  );

  it("Markdownに書いたHTMLは、要素にも文字にもしない", () => {
    const { container } = render(
      <MarkdownDocument markdown={"<script>alert(1)</script>\n\n本文"} />,
    );

    expect(container.querySelector("script")).toBeNull();
    expect(container.textContent?.trim()).toBe("本文");
  });
});
