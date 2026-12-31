/**
 * 評価のコマンドで共通の、引数の読み取りと結果の書き込み。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「共通の引数」「出力」
 */
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { databasePath } from "../../infra/common/database.ts";
import { parsePeriod, type Period, periodOptions } from "../../infra/common/period.ts";
import { readTarget, type Target } from "../../infra/common/target.ts";
import type { Contribution } from "./contribution.ts";
import { writeResults } from "./output.ts";
import { accountPerson } from "./ranking.ts";

/** 評価の関数。 */
export type Evaluate<T extends Contribution> = (options: {
  database: string;
  period: Period;
  target: Target | null;
}) => { contributions: T[]; label: string };

/**
 * 引数を読んで評価し、結果をresultsに書く。
 * 評価した貢献と、書いたフォルダを返す。
 */
export async function runEvaluation<T extends Contribution>(
  results: URL,
  { folder, kind, service }: { folder: string; kind: string; service: string },
  evaluate: Evaluate<T>,
): Promise<{ contributions: T[]; output: string }> {
  const { values } = parseArgs({
    options: {
      ...periodOptions,
      target: { type: "string" },
      "criterion-id": { type: "string" },
    },
  });
  const { contributions, label } = evaluate({
    database: databasePath(service),
    period: parsePeriod(values, new Date()),
    target: values.target === undefined ? null : await readTarget(values.target),
  });
  const output = await writeResults(fileURLToPath(results), contributions, {
    folder,
    kinds: [kind],
    personOf: accountPerson,
    criterionId: values["criterion-id"],
    period: label,
  });
  return { contributions, output };
}
