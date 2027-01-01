/** @see ./run.ts */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

/** 評価のコマンドを動かす。 */
const run = (folder: string, args: string[]) =>
  spawnSync(
    process.execPath,
    [fileURLToPath(new URL(`../${folder}/main.ts`, import.meta.url)), ...args],
    { encoding: "utf8" },
  );

describe("--min-stars", () => {
  it("GitHubの評価は、対象か--min-starsのどちらかが要る", () => {
    const { status, stderr } = run("code-github", ["--month", "2026-11"]);
    expect(status).toBe(1);
    expect(stderr).toContain("--targetと--min-starsの、どちらか1つを指定してください。");
  });

  it("GitHub以外の評価に付けると、理由を表示して終了コード1で終わる", () => {
    const args = ["--month", "2026-11", "--min-stars", "100"];
    const { status, stderr } = run("answer-stack-overflow", args);
    expect(status).toBe(1);
    expect(stderr).toContain("--min-starsを使えるのは、GitHubの評価だけです。");
  });
});

describe("--kinds", () => {
  it("知らない種類があれば、使える種類を表示して終了コード1で終わる", () => {
    const args = ["--month", "2026-11", "--kinds", "review,merge,commit"];
    const { status, stderr } = run("vulnerability-github", args);
    expect(status).toBe(1);
    expect(stderr.trim()).toBe(
      "--kindsに、知らない種類があります: review、merge、commit\n使える種類: vulnerability",
    );
  });

  it("code-githubの種類は、1つずつ確かめる", () => {
    const args = ["--month", "2026-11", "--kinds", "review,merge"];
    const { stderr } = run("code-github", args);
    expect(stderr).toContain(
      "知らない種類があります: merge\n使える種類: pull_request、co_author、",
    );
  });
});
