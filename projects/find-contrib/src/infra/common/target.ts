/**
 * 特定のOSSを指定するtarget.jsonを読む。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「対象の指定」
 * @see ./target.test.ts
 */
import { readFile } from "node:fs/promises";

import { CommandError } from "./command.ts";

export type Target = {
  name: string;
  repositories: string[];
  keywords: string[];
  zennTopics: string[];
  qiitaTags: string[];
  devToTags: string[];
  stackOverflowTags: string[];
  openCollective: string[];
  chromeExtensions: string[];
  translations: { repository: string; path: string }[];
};

/**
 * 対象のファイルを読む。
 * ない項目は空の配列にする。
 * 配列に空の文字列があれば、エラーにする。
 */
export async function readTarget(path: string): Promise<Target> {
  let written: Partial<Target> | null;
  try {
    written = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    throw new CommandError(`対象のファイルを読めません: ${path}\n${(error as Error).message}`);
  }
  if (!written?.name) throw new CommandError(`対象のファイルにnameがありません: ${path}`);
  // 空の名前は、すべての記事の題名に一致するため、受け付けない。
  for (const [item, values] of Object.entries(written)) {
    if (Array.isArray(values) && values.some((value) => String(value).trim() === "")) {
      throw new CommandError(
        `対象のファイルの${item}に空の文字列があります。指定しないときは[]と書いてください: ${path}`,
      );
    }
  }
  return {
    name: written.name,
    repositories: [],
    keywords: [],
    zennTopics: [],
    qiitaTags: [],
    devToTags: [],
    stackOverflowTags: [],
    openCollective: [],
    chromeExtensions: [],
    translations: [],
    ...written,
  };
}
