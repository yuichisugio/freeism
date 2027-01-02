/**
 * 手作業で作った3つの表を読む。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「サービスの点」
 * @see ./evaluate.test.ts
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { CommandError } from "../../infra/common/command.ts";
import { readCsv } from "../../infra/common/csv.ts";
import type { Lists, PublishedUsers } from "./ranking.ts";

/** このフォルダのファイルの場所を返す。 */
const pathOf = (name: string) => fileURLToPath(new URL(name, import.meta.url));

/** 行に分け、「#」から後ろの注釈と、空の行を除く。 */
export function parseLines(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.replace(/#.*/, "").trim())
    .filter((line) => line !== "");
}

/** ファイルを、注釈を除いた行にして読む。 */
const readLines = async (name: string) => parseLines(await readFile(pathOf(name), "utf8"));

/**
 * 公表された利用者数の行を、ドメインごとにまとめる。
 * 手で書く表なので、数や列の書き間違いと、同じドメインの2つの行を、エラーにする。
 */
export function parsePublishedUsers(rows: Record<string, string>[]): Map<string, PublishedUsers> {
  const published = new Map<string, PublishedUsers>();
  for (const row of rows) {
    const { domain, name, type, source } = row as Record<keyof PublishedUsers | "domain", string>;
    const users = Number(row.users);
    if (!(users > 0) || !source.startsWith("https://") || published.has(domain)) {
      throw new CommandError(
        `published-users.csvの行を読めません。数、出典のURL、重複を確かめてください: ${domain}`,
      );
    }
    published.set(domain, { name, users, type, source });
  }
  return published;
}

/** published-users.csvの行を読む。 */
async function readPublishedRows(): Promise<Record<string, string>[]> {
  const rows: Record<string, string>[] = [];
  for await (const row of readCsv(pathOf("published-users.csv"))) rows.push(row);
  return rows;
}

/** 3つの表を読む。 */
export async function readLists(): Promise<Lists> {
  const aliases = new Map<string, string>();
  for (const line of await readLines("aliases.txt")) {
    const [main, ...others] = line.split(/\s+/);
    for (const other of others) aliases.set(other, main!);
  }
  return {
    infraDomains: new Set(await readLines("infra-domains.txt")),
    aliases,
    publishedUsers: parsePublishedUsers(await readPublishedRows()),
  };
}
