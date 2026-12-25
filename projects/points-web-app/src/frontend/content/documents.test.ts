import { describe, expect, it } from "vite-plus/test";

import { extractSections } from "./markdown-sections";

/**
 * `content/`の日英のMarkdownの本文。
 * キーは`./terms.ja.md`のようなファイルの場所とする。
 */
const DOCUMENTS = import.meta.glob<string>("./**/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

/**
 * 日英で対になる文書の、言語を除いた場所の一覧。
 */
const DOCUMENT_PATHS = [
  ...new Set(Object.keys(DOCUMENTS).map((path) => path.replace(/\.(ja|en)\.md$/, ""))),
].toSorted();

/**
 * 日英の文書の構成を確かめる。
 * 見出しのidは章の出現順で付けるため、日英で章の並びがそろっていることを確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#ドキュメント画面
 * @see ./markdown-sections.ts
 */
describe("日英の文書", () => {
  it("すべての文書に、日本語と英語の両方がある", () => {
    expect(DOCUMENT_PATHS).toEqual([
      "./docs/api",
      "./docs/concept",
      "./docs/index",
      "./docs/usage",
      "./privacy",
      "./terms",
    ]);
    for (const path of DOCUMENT_PATHS) {
      expect(DOCUMENTS[`${path}.ja.md`]?.trim(), path).not.toBe("");
      expect(DOCUMENTS[`${path}.en.md`]?.trim(), path).not.toBe("");
    }
  });

  it.each(DOCUMENT_PATHS)("%sは、日英で見出しの数と階層の並びが一致する", (path) => {
    const levelsOf = (language: string) =>
      extractSections(DOCUMENTS[`${path}.${language}.md`] ?? "").map(({ id, level }) => [
        id,
        level,
      ]);

    expect(levelsOf("en")).toEqual(levelsOf("ja"));
  });

  it.each(DOCUMENT_PATHS)("%sは、h1を書かず、見出しの文字を空にしない", (path) => {
    for (const language of ["ja", "en"]) {
      const markdown = DOCUMENTS[`${path}.${language}.md`] ?? "";
      expect(markdown, language).not.toMatch(/^# /m);
      for (const { id, title } of extractSections(markdown)) {
        if (id !== undefined) expect(title?.trim(), `${language} ${id}`).not.toBe("");
      }
    }
  });
});
