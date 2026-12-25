import { parseArgs } from "node:util";

import { calculateCommand } from "./commands/calculate.ts";
import { compareCommand } from "./commands/compare.ts";
import { fetchCommand } from "./commands/fetch.ts";
import { MissingActivityError } from "./core/targets.ts";

const usage = [
  "使い方：",
  "ranking fetch --id {識別子} [--formula {版}] [--languages {言語,言語}] [--limit {件数}]",
  "ranking calculate --snapshot {識別子} --formula {版} [--revision {番号}] [--limit {件数}]",
  "ranking compare {前の識別子} {後の識別子}",
].join("\n");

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
    id: { type: "string" },
    languages: { type: "string" },
    snapshot: { type: "string" },
    formula: { type: "string" },
    revision: { type: "string" },
    limit: { type: "string" },
  },
});

try {
  const { id, snapshot, formula, revision, languages } = values;
  const limit = positiveInteger("limit", values.limit);

  if (positionals[0] === "fetch" && id) {
    await fetchCommand({ id, formula: formula ?? "f1", languages: languages?.split(","), limit });
  } else if (positionals[0] === "calculate" && snapshot && formula) {
    await calculateCommand({ snapshot, formula, revision: positiveInteger("revision", revision), limit });
  } else if (positionals[0] === "compare" && positionals[1] && positionals[2]) {
    await compareCommand(positionals[1], positionals[2]);
  } else {
    throw new Error(usage);
  }
} catch (error) {
  if (!(error instanceof MissingActivityError)) throw error;

  const repositories = error.missing.map(({ language, repository }) => `${language} ${repository}`);
  console.error(["貢献者データがありません：", ...repositories].join("\n"));
  process.exitCode = 1;
}
