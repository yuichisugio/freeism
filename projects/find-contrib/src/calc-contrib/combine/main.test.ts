/** @see ./main.ts */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

const script = fileURLToPath(new URL("./main.ts", import.meta.url));
let directory: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "combine-"));
});
afterEach(() => {
  rmSync(directory, { recursive: true });
});

/** コマンドを動かし、終了コードとエラーの文を返す。 */
function run(...args: string[]) {
  const { status, stderr } = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
  return { status, stderr: stderr.trim() };
}

describe("main.ts", () => {
  it("ファイルの指定がなければ、終了コード1で終わる", () => {
    expect(run()).toEqual({
      status: 1,
      stderr: "合算するresult.jsonlのパスを、1つ以上指定してください。",
    });
  });

  it("ないファイルなら、そのパスを表示して終了コード1で終わる", () => {
    const path = join(directory, "none.jsonl");
    expect(run(path)).toEqual({ status: 1, stderr: `${path}がありません。` });
  });

  it("フォルダなら、中のファイルを指定するように案内して終了コード1で終わる", () => {
    expect(run(directory)).toEqual({
      status: 1,
      stderr: `${directory}はフォルダです。中のresult.jsonlを指定してください。`,
    });
  });

  it("JSONとして読めない行があれば、そのパスを表示して終了コード1で終わる", () => {
    const path = join(directory, "result.jsonl");
    writeFileSync(path, "壊れた行\n");
    expect(run(path)).toEqual({
      status: 1,
      stderr: `${path}に、JSONとして読めない行があります。`,
    });
  });
});
