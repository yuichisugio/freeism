/**
 * 複数の評価の結果を合算するコマンド。
 * node src/calc-contrib/combine/main.ts {result.jsonl}... [--criterion-id {ID}]
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「合算」「Pointsに登録するCSV」
 * @see ./combine.test.ts
 * @see ./main.test.ts
 */
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { CommandError, runCommand } from "../../infra/common/command.ts";
import { type Contribution, readContributions } from "../common/contribution.ts";
import { writeResults } from "../common/output.ts";
import { combinedPerson, mergeDuplicates, periodOf } from "./combine.ts";

/** ファイルごとの貢献を読む。 */
async function readAll(paths: string[]): Promise<Contribution[][]> {
  const files: Contribution[][] = [];
  for (const path of paths) {
    const contributions: Contribution[] = [];
    files.push(contributions);
    try {
      for await (const contribution of readContributions(path)) contributions.push(contribution);
    } catch (error) {
      if (error instanceof SyntaxError) {
        throw new CommandError(`${path}に、JSONとして読めない行があります。`);
      }
      const { code } = error as NodeJS.ErrnoException;
      if (code === "ENOENT") throw new CommandError(`${path}がありません。`);
      if (code === "EISDIR") {
        throw new CommandError(`${path}はフォルダです。中のresult.jsonlを指定してください。`);
      }
      throw error;
    }
  }
  return files;
}

await runCommand(async () => {
  const { values, positionals } = parseArgs({
    options: { "criterion-id": { type: "string" } },
    allowPositionals: true,
  });
  if (positionals.length === 0) {
    throw new CommandError("合算するresult.jsonlのパスを、1つ以上指定してください。");
  }

  const contributions = mergeDuplicates(await readAll(positionals));

  await writeResults(fileURLToPath(new URL("./results/", import.meta.url)), contributions, {
    folder: "calc-contrib",
    kinds: [...new Set(contributions.map(({ kind }) => kind))].sort(),
    personOf: combinedPerson,
    criterionId: values["criterion-id"],
    period: periodOf(contributions),
  });
});
