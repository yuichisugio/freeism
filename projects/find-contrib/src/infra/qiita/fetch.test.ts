/** @see ./fetch.ts */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

const script = fileURLToPath(new URL("./fetch.ts", import.meta.url));

describe("fetch.ts", () => {
  it("トークンなしで全期間を指定すると、必要な環境変数を表示して終了コード1で終わる", () => {
    const { status, stderr } = spawnSync(process.execPath, [script, "--all"], {
      encoding: "utf8",
      env: { ...process.env, QIITA_TOKEN: "" },
    });
    expect(status).toBe(1);
    expect(stderr).toContain("QIITA_TOKEN");
  });
});
