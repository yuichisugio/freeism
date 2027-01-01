/**
 * サイトとスクリプトの点を比べるテストで使う、入力の量と、スクリプトの動かし方。
 * @see ./evaluation-points.test.ts
 * @see ./script-points.test.ts
 */
import { execFile } from "node:child_process";
import { cp } from "node:fs/promises";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { kindsOf, measure, type KindId, type Values } from "./lib/kinds.ts";
import { siteScripts } from "./lib/scripts.ts";

const run = promisify(execFile);
const packageRoot = fileURLToPath(new URL("../../", import.meta.url));
const kinds = kindsOf("ja");

// --------------------------------------------------
// 量と点
// --------------------------------------------------

/** バーの両端と途中と、結果の例の量。 */
export const inputsOf = (id: KindId): Values[] => {
  const edge = (choose: (limit: number) => number, option: number) =>
    Object.fromEntries(
      kinds[id].inputs.map((input) =>
        "options" in input
          ? [input.key, Object.keys(input.options)[option]!]
          : [input.key, choose(input.limit)],
      ),
    );
  const examples = siteScripts.flatMap(({ examples: people }) =>
    people.flatMap(({ deeds }) =>
      deeds.filter(({ kind }) => kind === id).map(({ values }) => values),
    ),
  );
  return [
    edge(() => 0, 0),
    edge((limit) => limit, 1),
    edge((limit) => Math.ceil(limit / 7), 0),
    ...examples,
  ];
};

/** サイトで試した点。 */
export const pointOf = (id: KindId, values: Values) => measure(kinds[id], values).point;

// --------------------------------------------------
// スクリプト
// --------------------------------------------------

/** src/のフォルダだけを、projectへコピーする。取得したデータと結果は除く。 */
export const copyFolders = async (project: string, folders: string[]) => {
  for (const path of ["package.json", ...folders.map((folder) => `src/${folder}`)]) {
    await cp(join(packageRoot, path), join(project, path), {
      recursive: true,
      filter: (source) => basename(source) !== "results",
    });
  }
};

/** 使い方のコマンドを、projectで動かす。 */
export const runShell = (command: string, project: string) =>
  run("bash", ["-c", command], { cwd: project });
