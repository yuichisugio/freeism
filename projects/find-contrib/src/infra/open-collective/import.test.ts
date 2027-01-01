/** @see ./import.ts */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

const script = fileURLToPath(new URL("./import.ts", import.meta.url));
/** import.tsを実際に動かす。 */
const run = (...args: string[]) =>
  spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });

describe("import.ts", () => {
  it("引数が足りなければ、必要な引数を表示して終了コード1で終わる", () => {
    const { status, stderr } = run();
    expect(status).toBe(1);
    expect(stderr).toContain("--fetched-at");
  });
});
