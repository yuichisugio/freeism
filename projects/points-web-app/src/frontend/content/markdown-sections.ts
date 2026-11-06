/**
 * 文書のMarkdownの1つの章。
 * 最初の見出しの前の本文は、見出しとidのない章とする。
 */
export interface MarkdownSection {
  /**
   * 見出しのid。
   * h2・h3を出現順に数えるため、日英で章の並びが同じなら同じidになる。
   */
  id: string | undefined;
  level: 2 | 3 | undefined;
  /** Markdownの記号を外した見出しの文字。 */
  title: string | undefined;
  /** 見出し（見出しのない章は本文）の、1から数えた行番号。 */
  line: number;
  /** 次の見出しまでの本文のMarkdown。 */
  text: string;
}

/**
 * 章の見出しの行。
 * 文書の見出しは、ATXのh2・h3だけで書く。
 */
const HEADING = /^(#{2,3}) +(.+?) *#* *$/;

/**
 * コードブロックの囲みの行。
 */
const CODE_FENCE = /^ {0,3}(?:```|~~~)/;

/**
 * 文書のMarkdownを、h2・h3の見出しごとの章に分ける。
 * 見出しのidは、h2・h3を出現順に数えた`section-<番号>`とし、言語を切り替えても同じ章を指すようにする。
 * コードブロックの中の`#`で始まる行は、見出しとして数えない。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#ドキュメントの全文検索
 * @see ./markdown-sections.test.ts
 */
export function extractSections(markdown: string): MarkdownSection[] {
  const sections: MarkdownSection[] = [];
  let current: MarkdownSection & { lines: string[] } = {
    id: undefined,
    level: undefined,
    title: undefined,
    line: 1,
    text: "",
    lines: [],
  };
  let inCodeBlock = false;
  const pushCurrent = () => {
    const { lines, ...section } = current;
    const text = lines.join("\n").trim();
    if (section.id !== undefined || text !== "") sections.push({ ...section, text });
  };
  for (const [index, line] of markdown.split("\n").entries()) {
    if (CODE_FENCE.test(line)) inCodeBlock = !inCodeBlock;
    const heading = inCodeBlock ? null : HEADING.exec(line);
    if (heading === null) {
      current.lines.push(line);
      continue;
    }
    pushCurrent();
    current = {
      id: `section-${sections.filter(({ id }) => id !== undefined).length + 1}`,
      level: heading[1] === "##" ? 2 : 3,
      title: toPlainText(heading[2]!),
      line: index + 1,
      text: "",
      lines: [],
    };
  }
  pushCurrent();
  return sections;
}

/**
 * 検索と抜粋のために、Markdownの記号を外した本文にする。
 * リンクは表示する文字だけを残し、強調・コード・引用・一覧の記号を外して、空白を1つにまとめる。
 * @see ./markdown-sections.test.ts
 */
export function toPlainText(markdown: string): string {
  return markdown
    .replaceAll(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replaceAll(/^ {0,3}(?:```|~~~).*$/gm, "")
    .replaceAll(/^\s*(?:[-*+>]|\d+\.)\s+/gm, "")
    .replaceAll(/\*+|__|`/g, "")
    .replaceAll(/\s+/g, " ")
    .trim();
}
