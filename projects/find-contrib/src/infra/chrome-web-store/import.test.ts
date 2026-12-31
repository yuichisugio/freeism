/** @see ./import.ts */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

const script = fileURLToPath(new URL("./import.ts", import.meta.url));

/** コマンドを動かし、終了コードとエラーの文を返す。 */
function run(...args: string[]) {
  const { status, stderr } = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
  return { status, stderr };
}

describe("import.ts", () => {
  it("引数が足りなければ、必要な引数を表示して終了コード1で終わる", () => {
    const { status, stderr } = run("--items", "items_basic.csv");
    expect(status).toBe(1);
    expect(stderr).toContain("--items、--unavailable、--fetched-at");
  });

  it("取得を始めた日時を読めなければ、その値を表示して終了コード1で終わる", () => {
    const { status, stderr } = run("--items", "a", "--unavailable", "b", "--fetched-at", "きのう");
    expect(status).toBe(1);
    expect(stderr).toContain("きのう");
  });
});
