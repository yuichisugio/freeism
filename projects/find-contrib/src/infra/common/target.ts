/**
 * 特定のOSSを指定するtarget.jsonを読む。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「対象の指定」
 * @see ./target.test.ts
 */
import { readFile } from "node:fs/promises";

import { CommandError } from "./command.ts";
import type { Period } from "./period.ts";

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
  /** {管理ツール}:{パッケージ}の形。 */
  packages: string[];
  translations: { repository: string; path: string }[];
};

/** 書かなくてよい項目と、書かないときの値。 */
const EMPTY: Omit<Target, "name"> = {
  repositories: [],
  keywords: [],
  zennTopics: [],
  qiitaTags: [],
  devToTags: [],
  stackOverflowTags: [],
  openCollective: [],
  chromeExtensions: [],
  packages: [],
  translations: [],
};

/**
 * 対象のファイルを読む。
 * ない項目は空の配列にする。
 * 知らない項目か、配列に空の文字列があるか、translationsのrepositoryかpathがないか空なら、エラーにする。
 */
export async function readTarget(path: string): Promise<Target> {
  let written: Partial<Target> | null;
  try {
    written = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    throw new CommandError(`対象のファイルを読めません: ${path}\n${(error as Error).message}`);
  }
  if (!written?.name) throw new CommandError(`対象のファイルにnameがありません: ${path}`);
  const items = ["name", ...Object.keys(EMPTY)];
  const unknown = Object.keys(written).filter((item) => !items.includes(item));
  if (unknown.length > 0) {
    throw new CommandError(
      `対象のファイルに、知らない項目があります: ${unknown.join("、")}\n` +
        `書ける項目: ${items.join("、")}`,
    );
  }
  // 空の名前は、すべての記事の題名に一致するため、受け付けない。
  for (const [item, values] of Object.entries(written)) {
    if (Array.isArray(values) && values.some((value) => String(value).trim() === "")) {
      throw new CommandError(
        `対象のファイルの${item}に空の文字列があります。指定しないときは[]と書いてください: ${path}`,
      );
    }
  }
  if (written.translations?.some((item) => !item.repository?.trim() || !item.path?.trim())) {
    throw new CommandError(
      `対象のファイルのtranslationsには、repositoryとpathを書いてください。リポジトリの全体が翻訳なら、pathは"."と書きます: ${path}`,
    );
  }
  return { ...EMPTY, name: written.name, ...written };
}

/** タグで絞って読めるサービスの、読む範囲。 */
export type FetchScope = { tags: string[] } | { tags?: undefined; from: string; to: string };

/**
 * 対象にタグがあれば小文字のタグを、なければ期間の月を、読む範囲として返す。
 * すべての全期間は量が多く読み終わらないため、エラーにする。
 */
export function fetchScope(
  target: Target | null | undefined,
  item: "devToTags" | "stackOverflowTags",
  period: Period,
): FetchScope {
  const tags = target?.[item].map((tag) => tag.toLowerCase()) ?? [];
  if (tags.length > 0) return { tags: [...new Set(tags)] };
  if (period.all) {
    throw new CommandError(
      `--allを使えるのは、--targetのファイルに${item}を書いたときだけです。--monthなどで期間を指定してください。`,
    );
  }
  return { from: period.from, to: period.to };
}
