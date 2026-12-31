/** @see ./fetch.ts */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

const script = fileURLToPath(new URL("./fetch.ts", import.meta.url));
/** fetch.tsを実際に動かす。 */
const run = (...args: string[]) =>
  spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "chrome-fetch-"));
});
afterEach(() => {
  rmSync(folder, { recursive: true });
});

describe("fetch.ts", () => {
  it("月を指定すると、--allを案内して終了コード1で終わる", () => {
    const { status, stderr } = run("--month", "2020-01");
    expect(status).toBe(1);
    expect(stderr).toContain("--all");
    expect(stderr).toContain("--refresh");
  });

  it("対象のファイルにIDでないものがあれば、それを表示して終了コード1で終わる", () => {
    const path = join(folder, "target.json");
    const chromeExtensions = ["https://chromewebstore.google.com/detail/x"];
    writeFileSync(path, JSON.stringify({ name: "x", chromeExtensions }));
    const { status, stderr } = run("--all", "--target", path);
    expect(status).toBe(1);
    expect(stderr).toContain(chromeExtensions[0]);
  });
});
