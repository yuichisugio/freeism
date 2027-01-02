/** @see ./fetch.ts */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

const script = fileURLToPath(new URL("./fetch.ts", import.meta.url));

describe("fetch.ts", () => {
  it.each([
    [[], "--month"],
    [["--month", "2026-11"], "CLOUDFLARE_API_TOKEN"],
  ])("引数が%jで、トークンがなければ、理由を表示して終了コード1で終わる", (args, message) => {
    const { status, stderr } = spawnSync(process.execPath, [script, ...args], {
      encoding: "utf8",
      env: { ...process.env, CLOUDFLARE_API_TOKEN: "" },
    });
    expect(status).toBe(1);
    expect(stderr).toContain(message);
  });
});
