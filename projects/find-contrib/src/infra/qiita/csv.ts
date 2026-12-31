/**
 * 引き継ぎ資料のCSVを、少しずつ読む。
 *
 * @see ./csv.test.ts
 */
import { createReadStream } from "node:fs";

/**
 * CSVを1行ずつ、見出しを項目の名前にして返す。
 * 引用符の中では、改行、カンマ、二重にした引用符も値として読む。
 */
export async function* readCsv(path: string): AsyncGenerator<Record<string, string>> {
  let header: string[] | undefined;
  let row: string[] = [];
  let field = "";
  let isQuoted = false;
  /** 引用符を閉じた直後か。続けて引用符が来たら、値の引用符とみなす。 */
  let hasClosed = false;

  for await (const chunk of createReadStream(path, "utf8")) {
    for (const char of chunk as string) {
      if (isQuoted) {
        if (char === '"') [isQuoted, hasClosed] = [false, true];
        else field += char;
        continue;
      }
      if (char === '"') {
        if (hasClosed) field += '"';
        isQuoted = true;
      } else if (char === ",") {
        row.push(field);
        field = "";
      } else if (char === "\n") {
        row.push(field);
        if (header) yield toRecord(header, row);
        else header = row.map((name) => name.replace("\uFEFF", ""));
        row = [];
        field = "";
      } else if (char !== "\r") {
        field += char;
      }
      hasClosed = false;
    }
  }
  // 最後の行に改行がないとき。
  if (header && (row.length > 0 || field !== "")) yield toRecord(header, [...row, field]);
}

/** 1行を、見出しの名前の項目にする。 */
function toRecord(header: string[], row: string[]): Record<string, string> {
  return Object.fromEntries(header.map((name, index) => [name, row[index]!]));
}
