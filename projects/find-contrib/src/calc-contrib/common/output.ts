/**
 * 評価の結果をresults/{実行日時}/に書いて、終わりを表示する。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「出力」
 * @see ./output.test.ts
 */
import { createWriteStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import type { Contribution } from "./contribution.ts";
import { pointsCsvs, rankingCsv } from "./csv.ts";
import { type Person, rank } from "./ranking.ts";

/**
 * パソコンの時刻を、YYYY-MM-DD-HH:MM:SS.mmmにする。
 * 続けて評価すると、同じ秒に終わることがあるため、ミリ秒まで入れる。
 */
function folderName(now: Date): string {
  const pad = (value: number, length = 2) => String(value).padStart(length, "0");
  const date = [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join("-");
  const time = [pad(now.getHours()), pad(now.getMinutes()), pad(now.getSeconds())].join(":");
  return `${date}-${time}.${pad(now.getMilliseconds(), 3)}`;
}

/**
 * result.jsonlの行を順に返す。
 * U+2028とU+2029は、読むときに行の区切りになるため、エスケープする。
 */
function* jsonLines(contributions: Iterable<Contribution>): Generator<string> {
  for (const contribution of contributions) {
    const json = JSON.stringify(contribution)
      .replaceAll("\u2028", "\\u2028")
      .replaceAll("\u2029", "\\u2029");
    yield `${json}\n`;
  }
}

/**
 * 順位のCSVを書き、件数と人数を返す。
 * 人の一覧は大きくなるため、書き終えたら手放す。
 */
async function writeRanking(
  path: string,
  contributions: Iterable<Contribution>,
  { kinds, personOf }: { kinds: string[]; personOf: (contribution: Contribution) => Person },
): Promise<{ count: number; people: number }> {
  const people = rank(contributions, personOf);
  await writeFile(path, rankingCsv(people, kinds));
  const count = people
    .flatMap((person) => [...person.kinds.values()])
    .reduce((total, kind) => total + kind.count, 0);
  return { count, people: people.length };
}

/**
 * result.jsonl、ranking.csv、points-{番号}.csvを書き、書いたフォルダを返す。
 * contributionsは、ファイルごとに最初から読む。
 * periodは、終わりに表示する対象の期間。
 */
export async function writeResults(
  directory: string,
  contributions: Iterable<Contribution>,
  options: {
    folder: string;
    kinds: string[];
    personOf: (contribution: Contribution) => Person;
    criterionId?: string;
    period: string;
    now?: Date;
  },
): Promise<string> {
  const output = join(directory, folderName(options.now ?? new Date()));
  await mkdir(output, { recursive: true });

  // 全体を1つの文字列にすると長さの上限を超えるため、1行ずつ書く。
  await pipeline(
    Readable.from(jsonLines(contributions)),
    createWriteStream(join(output, "result.jsonl")),
  );
  const { count, people } = await writeRanking(join(output, "ranking.csv"), contributions, options);
  let number = 1;
  for (const csv of pointsCsvs(contributions, options)) {
    await writeFile(join(output, `points-${number++}.csv`), csv);
  }

  console.log(`件数: ${count}、人数: ${people}、期間: ${options.period}\n出力: ${output}`);
  return output;
}
