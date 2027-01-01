/** @see ./fetch.ts */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

const script = fileURLToPath(new URL("./fetch.ts", import.meta.url));
/** fetch.tsを実際に動かす。 */
const run = (...args: string[]) =>
  spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });

describe("fetch.ts", () => {
  it("月を指定すると、--allを案内して終了コード1で終わる", () => {
    const { status, stderr } = run("--month", "2020-01");
    expect(status).toBe(1);
    expect(stderr).toContain("--all");
    expect(stderr).toContain("--refresh");
  });
});
