import { describe, expect, it } from "vite-plus/test";

import { goDirectCorrector, parseGoMod } from "./go-direct.ts";

describe("parseGoMod", () => {
  it("go.modの直接と間接を分け、replaceを読まない", () => {
    const text = `module x\nrequire github.com/a/one v1.0.0\nrequire (\n\tgithub.com/b/two v1.2.3\n\tgithub.com/c/three v0.1.0 // indirect\n)\nreplace (\n\tgithub.com/d/four v1.0.0 => ../four\n)`;

    expect([...parseGoMod(text)]).toEqual([
      ["github.com/a/one", "direct"],
      ["github.com/b/two", "direct"],
      ["github.com/c/three", "indirect"],
    ]);
  });

  it("引用符を除いた名前を返す", () => {
    expect([...parseGoMod(`require "example.com/x" v1.0.0`)]).toEqual([["example.com/x", "direct"]]);
  });

  it("空行が続くブロックも1秒以内に読み終える", () => {
    const text = `require (${"\n".repeat(100_000)}`;
    const startedAt = performance.now();

    expect([...parseGoMod(text)]).toEqual([]);
    expect(performance.now() - startedAt).toBeLessThan(1000);
  });
});

describe("goDirectCorrector", () => {
  it("標本の少ないパッケージを全体の割合へ寄せる", () => {
    // 全体の直接の割合は0.26。
    const usage = { a: { direct: 8, indirect: 2 }, rest: { direct: 18, indirect: 72 } };
    const correct = goDirectCorrector(usage, 5);

    expect(correct(1000, "a")).toBe(620);
    expect(correct(1000, "unseen")).toBe(260);
  });
});
