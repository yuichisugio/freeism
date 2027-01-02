/**
 * CSVの値を書き、取得済みのCSVを少しずつ読む。
 *
 * @see ./csv.test.ts
 */
import { createReadStream } from "node:fs";
import { pipeline } from "node:stream";
import { createGunzip } from "node:zlib";

// --------------------------------------------------
// 書く
// --------------------------------------------------

/** 値を二重引用符で囲む。 */
export const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;

/** 区切りの文字や改行のある値だけを囲む。 */
export const quoteIfNeeded = (value: string) => (/[",\r\n]/.test(value) ? quote(value) : value);

/**
 * 表計算ソフトが計算式として読む名前は、先頭に「'」を付ける。
 * 名前は、他人が自由に付けられるため。
 */
const asText = (name: string) => (/^[=+\-@\t\r\n]/.test(name) ? `'${name}` : name);

/** 他人が付けた名前を、CSVの1つの値にする。 */
export const textField = (name: string) => quoteIfNeeded(asText(name));

// --------------------------------------------------
// 読む
// --------------------------------------------------

/**
 * ファイルを文字列として開く。
 * 名前が.gzで終われば、gzipの圧縮を解く。
 */
function openText(path: string): NodeJS.ReadableStream {
  if (!path.endsWith(".gz")) return createReadStream(path, "utf8");
  // 読み取りと解凍のエラーは、返したストリームを読むときに投げられる。
  return pipeline(createReadStream(path), createGunzip(), () => {}).setEncoding("utf8");
}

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

  for await (const chunk of openText(path)) {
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
