/** @see ./fetch.ts */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

const script = fileURLToPath(new URL("./fetch.ts", import.meta.url));

describe("fetch.ts", () => {
  it.each([[[]], [["--service", "note"]]])(
    "サービスの指定がないか、知らない名前なら、使える名前を表示して終了コード1で終わる: %o",
    (args) => {
      const { status, stderr } = spawnSync(
        process.execPath,
        [script, "--month", "2026-11", ...args],
        { encoding: "utf8" },
      );
      expect(status).toBe(1);
      expect(stderr).toContain("zenn、qiita、dev-to");
    },
  );
});
