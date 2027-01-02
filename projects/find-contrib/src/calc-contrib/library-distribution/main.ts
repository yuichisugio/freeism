/**
 * ライブラリの点を、依存先へ分けるコマンド。
 * node src/calc-contrib/library-distribution/main.ts --points {result.json} [--weights weights.json]
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「ライブラリの点」
 * @see ./distribute.test.ts
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { CommandError, runCommand } from "../../infra/common/command.ts";
import { databasePath } from "../../infra/common/database.ts";
import { readDependencies } from "../../infra/github-dependencies/source.ts";
import { distributionCsv } from "./csv.ts";
import { DEFAULT_WEIGHTS, distribute, type Library, readWeights } from "./distribute.ts";

/** JSONのファイルを読む。 */
async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    throw new CommandError(`JSONを読めません: ${path}\n${(error as Error).message}`);
  }
}

/** library-scoreのresult.jsonから、分ける点と、そのライブラリを読む。 */
async function readLibrary(path: string): Promise<Library & { month: string }> {
  const result = (await readJson(path)) as (Library & { month: string }) | null;
  if (!Number.isFinite(result?.points) || !Array.isArray(result?.repositories)) {
    throw new CommandError(`library-scoreのresult.jsonを指定してください: ${path}`);
  }
  const { name, month, repositories, points } = result;
  return { name, month, repositories, points };
}

/** 重みのファイルを読む。 */
async function readWeightsFile(path: string) {
  const written = await readJson(path);
  try {
    return readWeights(written);
  } catch (error) {
    throw new CommandError(`${path}\n${(error as Error).message}`);
  }
}

await runCommand(async () => {
  const { values } = parseArgs({
    options: { points: { type: "string" }, weights: { type: "string" } },
  });
  if (values.points === undefined) {
    throw new CommandError("--pointsで、library-scoreのresult.jsonを指定してください。");
  }
  const library = await readLibrary(values.points);
  const weights =
    values.weights === undefined ? DEFAULT_WEIGHTS : await readWeightsFile(values.weights);

  // パッケージだけの対象は、依存を読むリポジトリがない。
  const read =
    library.repositories.length === 0
      ? { repositories: [], dependencies: [] }
      : readDependencies(databasePath("github-dependencies"), library.repositories);
  // 名前を変えたあとの自身も除けるように、今の名前を足す。
  const repositories = [...new Set([...library.repositories, ...read.repositories])];
  const { rows, unmatched } = distribute({ ...library, repositories }, read.dependencies, weights);
  if (unmatched.length > 0) {
    console.log(`重みに書いた名前が、依存先にありません: ${unmatched.join("、")}`);
  }

  // 実行日時は、手元の時刻のYYYY-MM-DD-HH:MM:SS.mmm。
  const now = new Date();
  const time = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString();
  const output = join(
    fileURLToPath(new URL("./results/", import.meta.url)),
    time.slice(0, 23).replace("T", "-"),
  );
  await mkdir(output, { recursive: true });
  const result = { ...library, ...weights, distribution: rows };
  await writeFile(join(output, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
  await writeFile(join(output, "distribution.csv"), distributionCsv(rows));
  console.log(
    `${library.name}: ${library.points.toFixed(1)}点を、本体と依存先${rows.length - 1}件に分けました\n出力: ${output}`,
  );
});
