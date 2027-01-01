/**
 * 評価のコマンドで共通の、引数の読み取りと結果の書き込み。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の引数」「出力」
 */
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { CommandError } from "../../infra/common/command.ts";
import { databasePath } from "../../infra/common/database.ts";
import { parsePeriod, type Period, periodOptions } from "../../infra/common/period.ts";
import { readTarget, type Target } from "../../infra/common/target.ts";
import type { Contribution } from "./contribution.ts";
import { writeResults } from "./output.ts";
import { accountPerson } from "./ranking.ts";

/**
 * 評価の関数。
 * 件数が多ければ、配列の代わりに、読むたびに最初から1件ずつ返すものを返してよい。
 */
export type Evaluate<T extends Iterable<Contribution>, K extends string> = (options: {
  database: string;
  period: Period;
  target: Target | null;
  /** GitHubだけで使う、--min-starsの値。 */
  minStars?: string;
  /** 数える種類。 */
  kinds: K[];
}) => { contributions: T; label: string };

/**
 * --kindsを、allの並びの種類にする。
 * 省かれていれば、allのすべてにする。
 */
function parseKinds<K extends string>(value: string | undefined, all: K[]): K[] {
  if (value === undefined) return all;
  const names = value.split(",").map((name) => name.trim());
  const unknown = names.filter((name) => !(all as string[]).includes(name));
  if (unknown.length > 0) {
    throw new CommandError(
      `--kindsに、知らない種類があります: ${unknown.join("、")}\n使える種類: ${all.join("、")}`,
    );
  }
  return all.filter((kind) => names.includes(kind));
}

/**
 * 引数を読んで評価し、結果をresultsに書く。
 * 評価した貢献と、書いたフォルダを返す。
 */
export async function runEvaluation<T extends Iterable<Contribution>, K extends string>(
  results: URL,
  { folder, kinds: allKinds, service }: { folder: string; kinds: K[]; service: string },
  evaluate: Evaluate<T, K>,
): Promise<{ contributions: T; output: string }> {
  const { values } = parseArgs({
    options: {
      ...periodOptions,
      target: { type: "string" },
      "min-stars": { type: "string" },
      "criterion-id": { type: "string" },
      kinds: { type: "string" },
    },
  });
  const minStars = values["min-stars"];
  if (minStars !== undefined && service !== "github") {
    throw new CommandError("--min-starsを使えるのは、GitHubの評価だけです。");
  }
  const kinds = parseKinds(values.kinds, allKinds);
  const { contributions, label } = evaluate({
    database: databasePath(service),
    period: parsePeriod(values, new Date()),
    target: values.target === undefined ? null : await readTarget(values.target),
    minStars,
    kinds,
  });
  const output = await writeResults(fileURLToPath(results), contributions, {
    folder,
    kinds,
    personOf: accountPerson,
    criterionId: values["criterion-id"],
    period: label,
  });
  return { contributions, output };
}
