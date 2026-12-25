import { describe, expect, it } from "vite-plus/test";

import { SEARCHABLE_PAGES, type SearchSection, searchDocuments } from "./document-search";

/**
 * 検索の対象の章を作る。
 */
function sectionOf(sectionId: string, title: string, text: string): SearchSection {
  return { page: SEARCHABLE_PAGES[0], sectionId, title, text };
}

/**
 * 全文検索の一致の条件と抜粋を確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#ドキュメントの全文検索
 * @see ./document-search.ts
 */
describe("searchDocuments", () => {
  it("空白で区切った全ての語を含む章だけを返し、一部の語だけを含む章は返さない", () => {
    const sections = [
      sectionOf("section-1", "譲渡", "ポイントを譲渡する。"),
      sectionOf("section-2", "交換", "ポイントを交換する。"),
    ];

    expect(searchDocuments(sections, "ポイント 交換").map(({ sectionId }) => sectionId)).toEqual([
      "section-2",
    ]);
  });

  it("見出しにだけ語がある章も返す", () => {
    const sections = [sectionOf("section-1", "Idempotency-Key", "ヘッダーが必要です。")];

    expect(searchDocuments(sections, "idempotency").map(({ sectionId }) => sectionId)).toEqual([
      "section-1",
    ]);
  });

  it("抜粋は、本文の途中にある語の前後を切り出し、前後に省略の記号を付ける", () => {
    const text = `${"あ".repeat(100)}交換${"い".repeat(200)}`;

    const [result] = searchDocuments([sectionOf("section-1", "見出し", text)], "交換");

    expect(result?.excerpt).toBe(`…${"あ".repeat(30)}交換${"い".repeat(90)}…`);
  });
});
