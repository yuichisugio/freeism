/** @see ./fetch.ts */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { databasePath } from "../common/database.ts";
import { clientOptions } from "./api.ts";

const script = fileURLToPath(new URL("./fetch.ts", import.meta.url));
const directory = mkdtempSync(join(tmpdir(), "github-fetch-"));
const write = (name: string, repositories: string[]) => {
  const path = join(directory, name);
  writeFileSync(path, JSON.stringify({ name: "hono", repositories }));
  return path;
};
const hono = write("hono.json", ["honojs/hono"]);
const empty = write("empty.json", []);
afterAll(() => rmSync(directory, { recursive: true }));

describe("fetch.ts", () => {
  it.each([
    ["対象もスター数も指定しない", [], "どちらか1つ"],
    ["対象とスター数の両方を指定する", ["--target", hono, "--min-stars", "10"], "どちらか1つ"],
    ["スター数が整数でない", ["--min-stars", "1k"], "1以上の整数"],
    ["対象のファイルにリポジトリがない", ["--target", empty], "repositories"],
    ["トークンがない", ["--target", hono], "GITHUB_TOKEN"],
  ])("%sと、理由を表示して終了コード1で終わる", (_case, args, reason) => {
    const { GITHUB_TOKEN: _, ...env } = process.env;
    const before = existsSync(databasePath("github"));
    const { status, stderr } = spawnSync(
      process.execPath,
      [script, "--month", "2026-11", ...args],
      { encoding: "utf8", env },
    );
    expect(status).toBe(1);
    expect(stderr).toContain(reason);
    expect(existsSync(databasePath("github"))).toBe(before);
  });
});

describe("fetch-advisories.ts", () => {
  it("引数を付けると、取得を始めずに終了コード1で終わる", () => {
    const { GITHUB_TOKEN: _, ...env } = process.env;
    const advisories = fileURLToPath(new URL("./fetch-advisories.ts", import.meta.url));
    const { status, stderr } = spawnSync(process.execPath, [advisories, "--month", "2026-11"], {
      encoding: "utf8",
      env,
    });
    expect(status).toBe(1);
    expect(stderr).toContain("--month");
  });
});

describe("clientOptions", () => {
  const { headers, resumeAt } = clientOptions("test-token", 10);

  it("トークンをヘッダーで送る", () => {
    expect(headers!("")).toEqual({ Authorization: "Bearer test-token" });
  });

  it("点数の残りが10を切ったら、戻る時刻まで待つ", () => {
    const quota = (remaining: string) =>
      resumeAt!(new Headers({ "x-ratelimit-remaining": remaining, "x-ratelimit-reset": "1000" }));
    expect(quota("10")).toBeUndefined();
    expect(quota("9")).toBe(1_001_000);
    expect(resumeAt!(new Headers())).toBeUndefined();
  });
});
