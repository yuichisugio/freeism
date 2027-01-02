/** @see ./import.ts */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

const script = fileURLToPath(new URL("./import.ts", import.meta.url));

describe("import.ts", () => {
  it.each([
    [["--month", "2026-11"], "--monthと--input"],
    [["--month", "2026-13", "--input", "a"], "2026-13"],
  ])("引数が%jなら、理由を表示して終了コード1で終わる", (args, message) => {
    const { status, stderr } = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
    expect(status).toBe(1);
    expect(stderr).toContain(message);
  });
});
