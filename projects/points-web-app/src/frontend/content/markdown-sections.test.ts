import { describe, expect, it } from "vite-plus/test";

import { extractSections, toPlainText } from "./markdown-sections";

/**
 * 文書のMarkdownを章に分け、言語に共通の見出しのidを付けることを確かめる。
 * @see ./markdown-sections.ts
 */
describe("extractSections", () => {
  it("h2・h3を出現順に数えたidを付け、最初の見出しの前の本文はidのない章にする", () => {
    const markdown = [
      "前書きです。",
      "",
      "## 第1章",
      "本文1",
      "### 1.1 節",
      "本文2",
      "## 第2章",
      "本文3",
    ].join("\n");

    expect(extractSections(markdown)).toEqual([
      { id: undefined, level: undefined, title: undefined, line: 1, text: "前書きです。" },
      { id: "section-1", level: 2, title: "第1章", line: 3, text: "本文1" },
      { id: "section-2", level: 3, title: "1.1 節", line: 5, text: "本文2" },
      { id: "section-3", level: 2, title: "第2章", line: 7, text: "本文3" },
    ]);
  });

  it("コードブロックの中の#で始まる行は見出しとして数えない", () => {
    const markdown = ["## 例", "```sh", "## not a heading", "```", "## 次"].join("\n");

    expect(extractSections(markdown).map(({ id, title }) => [id, title])).toEqual([
      ["section-1", "例"],
      ["section-2", "次"],
    ]);
  });
});

describe("toPlainText", () => {
  it("リンク・強調・コードの記号を外し、空白をまとめる", () => {
    expect(toPlainText("- [使い方](/docs/usage)を**読む**。\n`QUERY`で\n\n> 取得")).toBe(
      "使い方を読む。 QUERYで 取得",
    );
  });
});
