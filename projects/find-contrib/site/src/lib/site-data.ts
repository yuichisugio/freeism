/**
 * 順位のデータを、ビルドのときに読む。
 * @see ../../../src/oss-contributor-ranking/commands/export-site.ts
 */
import { readFile } from "node:fs/promises";
import { publicDir } from "astro:config/server";

import type { Language } from "../../../src/oss-contributor-ranking/core/types.ts";
import type { Lists, OssEntry, Summary, TopEntry } from "./data.ts";

/** data/の1ファイルを読む。 */
const read = async <T>(path: string) =>
  JSON.parse(await readFile(new URL(`data/${path}`, publicDir), "utf8")) as T;

/** 版の識別子、計算式、件数を読む。 */
export const readSummary = () => read<Summary>("summary.json");

/** 全体か言語別の、上位の人を読む。 */
export const readTop = (name: "all" | Language) => read<TopEntry[]>(`top/${name}.json`);

/** 言語の対象のOSSを、点の多い順に読む。 */
export const readOss = (language: Language) => read<OssEntry[]>(`oss/${language}.json`);

/** 除外などの一覧を読む。 */
export const readLists = () => read<Lists>("lists.json");
