/** @see ./fetch.ts */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

const script = fileURLToPath(new URL("./fetch.ts", import.meta.url));

describe("fetch.ts", () => {
  it.each([
    ["キーなしで月のすべてを指定", ["--month", "2026-11"], "DEV_TO_API_KEY"],
    ["対象なしで全期間を指定", ["--all"], "devToTags"],
  ])("%sすると、要るものを表示して終了コード1で終わる", (_case, args, message) => {
    const { status, stderr } = spawnSync(process.execPath, [script, ...args], {
      encoding: "utf8",
      env: { ...process.env, DEV_TO_API_KEY: "" },
    });
    expect(status).toBe(1);
    expect(stderr).toContain(message);
  });
});
