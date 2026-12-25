import { describe, expect, it } from "vite-plus/test";

import { correctGoDirect, parseGoMod } from "./go-direct.ts";

describe("parseGoMod", () => {
  it("go.modの直接と間接を分け、replaceを読まない", () => {
    const text = `module x\nrequire github.com/a/one v1.0.0\nrequire (\n\tgithub.com/b/two v1.2.3\n\tgithub.com/c/three v0.1.0 // indirect\n)\nreplace (\n\tgithub.com/d/four v1.0.0 => ../four\n)`;

    expect([...parseGoMod(text)]).toEqual([
      ["github.com/a/one", "direct"],
      ["github.com/b/two", "direct"],
      ["github.com/c/three", "indirect"],
    ]);
  });
});

describe("correctGoDirect", () => {
  it("標本の少ないパッケージを全体の割合へ寄せる", () => {
    // 全体の直接の割合は0.26。
    const usage = { a: { direct: 8, indirect: 2 }, rest: { direct: 18, indirect: 72 } };

    expect(correctGoDirect(1000, "a", usage, 5)).toBe(620);
    expect(correctGoDirect(1000, "unseen", usage, 5)).toBe(260);
  });
});
