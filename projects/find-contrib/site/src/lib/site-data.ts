/**
 * OSS全体の順位のデータを、ビルドのときに読む。
 * @see ../../../src/oss-contributor-ranking/commands/export-site.ts
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { publicDir } from "astro:config/server";

import type { Lists, Summary, TopEntry, UserShard } from "./data.ts";
import { formula } from "./kinds.ts";
import { shardOf } from "./user-shard.ts";

const urlOf = (path: string) => new URL(`data/${path}`, publicDir);
/** data/の1ファイルを読む。 */
const read = async <T>(path: string) => JSON.parse(await readFile(urlOf(path), "utf8")) as T;

/**
 * 版の識別子、計算式、件数を読む。
 * 順位のデータを書き出していなければ、nullを返す。
 * @throws データの重みが、サイトの計算に使う設定と違うとき。
 */
export async function readSummary(): Promise<Summary | null> {
  if (!existsSync(urlOf("summary.json"))) return null;

  const summary = await read<Summary>("summary.json");
  if (JSON.stringify(summary.formula.weights) !== JSON.stringify(formula.weights)) {
    throw new Error(`順位のデータの重みが、サイトの計算式（${formula.version}）と違います：${summary.id}`);
  }
  return summary;
}

/** 全体の上位の人と、1位の人の結果を読む。 */
export async function readTop() {
  const top = await read<TopEntry[]>("top/all.json");
  const { login } = top[0]!;
  const shard = await read<UserShard>(`users/${await shardOf(login)}.json`);
  return { top, first: shard[login.toLowerCase()]! };
}

/** 除外などの一覧を読む。 */
export const readLists = () => read<Lists>("lists.json");
