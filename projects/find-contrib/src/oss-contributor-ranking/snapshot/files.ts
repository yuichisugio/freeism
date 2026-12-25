import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { pipeline } from "node:stream";
import { pipeline as pipelinePromise } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";

// --------------------------------------------------
// 書き込み
// --------------------------------------------------

/**
 * 一時ファイルへ書いてから改名する。
 * 途中で止まっても、書きかけの内容は読まれない。
 */
async function replaceFile(path: string, write: (temporary: string) => Promise<void>): Promise<void> {
  const temporary = `${path}.tmp`;
  await write(temporary);
  await rename(temporary, path);
}

/**
 * 隣の一時フォルダへ全部書いてから、フォルダを入れ替える。
 * 途中で止まっても、既存のフォルダに新旧のファイルが混ざらない。
 * 前に残った一時フォルダは、消してから使う。
 * @see ./snapshot.test.ts
 */
export async function replaceDirectory(
  directory: string,
  write: (temporary: string) => Promise<void>,
): Promise<void> {
  const temporary = `${directory}.tmp`;
  await rm(temporary, { recursive: true, force: true });
  await mkdir(temporary, { recursive: true });
  await write(temporary);
  await rm(directory, { recursive: true, force: true });
  await rename(temporary, directory);
}

/**
 * 文字列を順にgzipして書く。
 * 全体を1つの文字列にせず、書き込み先の詰まりに合わせて読み進める。
 */
export async function writeGzip(path: string, chunks: Iterable<string>): Promise<void> {
  await replaceFile(path, (temporary) => pipelinePromise(chunks, createGzip(), createWriteStream(temporary)));
}

/** 値を1行ずつのJSONにする。 */
function* toLines(rows: Iterable<unknown>): Iterable<string> {
  for (const row of rows) yield `${JSON.stringify(row)}\n`;
}

/**
 * 値を1行1件のJSONにして、gzipして書く。
 * @see ./snapshot.test.ts
 */
export async function writeJsonLines(path: string, rows: Iterable<unknown>): Promise<void> {
  await writeGzip(path, toLines(rows));
}

/** 値を整形したJSONで書く。 */
export async function writeJson(path: string, value: unknown): Promise<void> {
  await replaceFile(path, (temporary) => writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`));
}

// --------------------------------------------------
// 読み込み
// --------------------------------------------------

/** JSONのファイルを読む。 */
export async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, "utf8")) as T;
}

/**
 * writeJsonLinesで書いたファイルを、1件ずつ読む。
 * JSONの文字列に含まれるU+2028で分けないように、改行は"\n"だけとする。
 * @see ./snapshot.test.ts
 */
export async function* readJsonLines<T>(path: string): AsyncIterable<T> {
  // 読み込みと展開の失敗は、下のfor awaitが投げる。
  const text = pipeline(createReadStream(path), createGunzip(), () => {}).setEncoding("utf8");

  let rest = "";
  for await (const chunk of text) {
    rest += chunk;
    // 長い行を何度も分割し直さないように、改行が届いたときだけ分ける。
    if (!(chunk as string).includes("\n")) continue;

    const lines = rest.split("\n");
    rest = lines.pop()!;
    for (const line of lines) yield JSON.parse(line) as T;
  }
}
