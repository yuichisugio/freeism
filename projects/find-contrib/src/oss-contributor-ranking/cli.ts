import { parseArgs } from "node:util";

import { calculateCommand } from "./commands/calculate.ts";
import { MissingActivityError } from "./core/targets.ts";

const usage = "使い方：ranking calculate --snapshot {識別子} --formula {版} [--revision {番号}] [--limit {件数}]";

/** 指定された数値の引数を、1以上の整数にする。 */
function positiveInteger(name: string, value: string | undefined): number | undefined {
  if (value === undefined) return undefined;

  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) throw new Error(`--${name}は1以上の整数で指定してください`);
  return number;
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    snapshot: { type: "string" },
    formula: { type: "string" },
    revision: { type: "string" },
    limit: { type: "string" },
  },
});

try {
  const { snapshot, formula, revision, limit } = values;
  if (positionals[0] !== "calculate" || !snapshot || !formula) throw new Error(usage);

  await calculateCommand({
    snapshot,
    formula,
    revision: positiveInteger("revision", revision),
    limit: positiveInteger("limit", limit),
  });
} catch (error) {
  if (!(error instanceof MissingActivityError)) throw error;

  const repositories = error.missing.map(({ language, repository }) => `${language} ${repository}`);
  console.error(["貢献者データがありません：", ...repositories].join("\n"));
  process.exitCode = 1;
}
