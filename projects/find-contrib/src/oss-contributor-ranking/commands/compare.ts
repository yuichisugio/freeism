import { join } from "node:path";

import { compareResults } from "../core/compare.ts";
import { readResult, rootDirectory } from "./calculate.ts";

/**
 * results/rankings/の2つの結果を比べて、標準出力へ出す。
 * @see ../cli.ts
 */
export async function compareCommand(before: string, after: string): Promise<void> {
  const rankings = join(rootDirectory, "results/rankings");
  console.log(
    compareResults(await readResult(join(rankings, before)), await readResult(join(rankings, after))),
  );
}
