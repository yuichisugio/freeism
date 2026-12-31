/** @see ./fetch.ts */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vite-plus/test";

const script = fileURLToPath(new URL("./fetch.ts", import.meta.url));
const directory = mkdtempSync(join(tmpdir(), "stack-overflow-fetch-"));
const target = join(directory, "target.json");
writeFileSync(target, '{"name":"hono"}');
afterAll(() => rmSync(directory, { recursive: true }));

describe("fetch.ts", () => {
  it.each([
    ["対象なしで全期間を指定", ["--all"]],
    ["タグのない対象を指定", ["--month", "2026-11", "--target", target]],
  ])("%sすると、stackOverflowTagsが要ることを表示して終了コード1で終わる", (_case, args) => {
    const { status, stderr } = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
    expect(status).toBe(1);
    expect(stderr).toContain("stackOverflowTags");
  });
});
